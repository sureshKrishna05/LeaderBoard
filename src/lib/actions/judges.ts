"use server";

import { and, desc, eq, gt, inArray, isNull } from "drizzle-orm";
import { nanoid } from "nanoid";
import { z } from "zod";
import { db } from "@/db";
import {
  events,
  judgeInvites,
  judgePanelAssignments,
  judgeSessions,
  judges,
  panels,
} from "@/db/schema";
import { getSessionUid } from "@/lib/actions/auth";
import {
  getDummyPasswordHash,
  hashPassword,
  isPasswordByteLengthValid,
  MAX_PASSWORD_BYTES,
  runWithScryptBudget,
  verifyPassword,
} from "@/lib/password";
import {
  clearJudgeSessionCookie,
  JUDGE_SESSION_TTL_SEC,
  revokeCurrentJudgeSession,
  setJudgeSessionCookie,
} from "@/lib/judge-auth";
import {
  checkRateLimit,
  getRequestMeta,
  rateLimitErrorMessage,
} from "@/lib/rate-limit";
import { entityIdSchema, MAX_PANELS_PER_TRACK } from "@/lib/schemas";
import { generateOpaqueToken, hashToken } from "@/lib/tokens";
import { logger, scrubErrorMessage } from "@/lib/logger";
import { invalidateEventCache } from "@/lib/queries";

const INVITE_TTL_HOURS_DEFAULT = 24;

const createInviteSchema = z.object({
  eventId: entityIdSchema,
  displayName: z.string().trim().min(1, "Judge name is required").max(120),
  assignedStageIds: z.array(entityIdSchema).max(20).optional().default([]),
  assignedPanelIds: z.array(entityIdSchema).max(MAX_PANELS_PER_TRACK).optional().default([]),
  expiresInHours: z.number().int().min(1).max(168).optional().default(INVITE_TTL_HOURS_DEFAULT),
});

const redeemInviteSchema = z.object({
  inviteToken: z.string().trim().min(20).max(128).regex(/^[A-Za-z0-9_-]+$/),
});

const sharedEnrollmentSchema = z.object({
  qrToken: z.string().trim().min(8).max(128).regex(/^[A-Za-z0-9_-]+$/),
  displayName: z.string().trim().min(1, "Please enter your name").max(120),
});

const MIN_JUDGE_PASSWORD_LENGTH = 8;

const judgeUsernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, "Username must be at least 3 characters")
  .max(48, "Username must be at most 48 characters")
  .regex(
    /^[a-z0-9._-]+$/,
    "Username may contain only lowercase letters, numbers, dots, underscores, and hyphens",
  );

const judgePasswordSchema = z
  .string()
  .min(MIN_JUDGE_PASSWORD_LENGTH, `Password must be at least ${MIN_JUDGE_PASSWORD_LENGTH} characters`)
  .refine(isPasswordByteLengthValid, {
    message: `Password must not exceed ${MAX_PASSWORD_BYTES} bytes`,
  });

const createJudgeAccountSchema = z.object({
  eventId: entityIdSchema,
  displayName: z.string().trim().min(1, "Judge name is required").max(120),
  username: judgeUsernameSchema,
  password: judgePasswordSchema,
  assignedStageIds: z.array(entityIdSchema).max(20).optional().default([]),
  assignedPanelIds: z.array(entityIdSchema).max(MAX_PANELS_PER_TRACK).optional().default([]),
});

const resetJudgePasswordSchema = z.object({
  eventId: entityIdSchema,
  judgeId: entityIdSchema,
  password: judgePasswordSchema,
});

const judgeLoginSchema = z.object({
  eventId: entityIdSchema,
  username: judgeUsernameSchema,
  password: z
    .string()
    .min(1, "Password is required")
    .refine(isPasswordByteLengthValid, { message: "Invalid username or password." }),
});

async function requireOwnedEvent(eventId: string) {
  const uid = await getSessionUid();
  if (!uid) return { uid: null, meta: null, error: "Not authenticated" };

  const meta = await getRequestMeta();
  const rl = await checkRateLimit("admin", meta.ipKey, meta);
  if (!rl.allowed) return { uid: null, meta, error: rateLimitErrorMessage(rl) };

  const [eventRow] = await db
    .select({ id: events.id, adminUid: events.adminUid, stages: events.stages })
    .from(events)
    .where(and(eq(events.id, eventId), eq(events.adminUid, uid)))
    .limit(1);

  if (!eventRow) return { uid: null, meta, error: "Event not found or unauthorized" };
  return { uid, meta, eventRow, error: null };
}

/**
 * Create a single-use, event-bound judge invitation.
 * Only the SHA-256 digest is persisted; the raw token is returned ONCE to the owner (F-15).
 */
export async function createJudgeInvite(input: {
  eventId: string;
  displayName: string;
  assignedStageIds?: string[];
  assignedPanelIds?: string[];
  expiresInHours?: number;
}) {
  const parsed = createInviteSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message || "Invalid input" };
  }

  const owned = await requireOwnedEvent(parsed.data.eventId);
  if (!owned.uid || !owned.eventRow) return { error: owned.error };

  const uniquePanelIds = Array.from(new Set(parsed.data.assignedPanelIds));
  let validPanels: { id: string; trackId: string }[] = [];
  if (uniquePanelIds.length > 0) {
    validPanels = await db
      .select({ id: panels.id, trackId: panels.trackId })
      .from(panels)
      .where(
        and(eq(panels.eventId, parsed.data.eventId), inArray(panels.id, uniquePanelIds)),
      );
    if (validPanels.length !== uniquePanelIds.length) {
      return { error: "One or more selected panels do not belong to this event." };
    }
  }

  const { token, tokenHash } = generateOpaqueToken();
  const judgeId = `j_${nanoid(12)}`;
  const inviteId = `inv_${nanoid(12)}`;
  const now = new Date();
  const expiresAt = new Date(
    now.getTime() + parsed.data.expiresInHours * 60 * 60 * 1000,
  );

  await db.transaction(async (tx) => {
    await tx.insert(judges).values({
      id: judgeId,
      eventId: parsed.data.eventId,
      displayName: parsed.data.displayName,
      status: "approved",
      assignedStageIds: parsed.data.assignedStageIds,
      source: "invite",
      approvedAt: now,
    });

    if (validPanels.length > 0) {
      await tx.insert(judgePanelAssignments).values(
        validPanels.map((p) => ({
          eventId: parsed.data.eventId,
          judgeId,
          trackId: p.trackId,
          panelId: p.id,
        })),
      );
    }

    await tx.insert(judgeInvites).values({
      id: inviteId,
      eventId: parsed.data.eventId,
      judgeId,
      tokenHash,
      expiresAt,
      createdBy: owned.uid!,
    });
  });

  logger.info(
    {
      event: "judge.invite_created",
      eventId: parsed.data.eventId,
      judgeId,
      inviteId,
      actorId: owned.uid,
      requestId: owned.meta?.requestId,
    },
    "Judge invite created",
  );

  return {
    success: true,
    judgeId,
    inviteId,
    invitePath: `/invite/${token}`,
    expiresAt: expiresAt.toISOString(),
  };
}

/**
 * Reissue a fresh invitation for an existing judge without duplicating scores.
 * Revokes prior unredeemed invites for that judge.
 */
export async function reissueJudgeInvite(
  eventId: string,
  judgeId: string,
  expiresInHours = INVITE_TTL_HOURS_DEFAULT,
) {
  const owned = await requireOwnedEvent(eventId);
  if (!owned.uid) return { error: owned.error };

  const [judge] = await db
    .select({ id: judges.id })
    .from(judges)
    .where(and(eq(judges.eventId, eventId), eq(judges.id, judgeId)))
    .limit(1);

  if (!judge) return { error: "Judge not found" };

  const { token, tokenHash } = generateOpaqueToken();
  const inviteId = `inv_${nanoid(12)}`;
  const now = new Date();
  const expiresAt = new Date(
    now.getTime() + Math.min(168, Math.max(1, expiresInHours)) * 60 * 60 * 1000,
  );

  await db.transaction(async (tx) => {
    await tx
      .update(judgeInvites)
      .set({ revokedAt: now })
      .where(
        and(
          eq(judgeInvites.eventId, eventId),
          eq(judgeInvites.judgeId, judgeId),
          isNull(judgeInvites.revokedAt),
        ),
      );

    await tx
      .update(judges)
      .set({ status: "approved", revokedAt: null, approvedAt: now })
      .where(and(eq(judges.eventId, eventId), eq(judges.id, judgeId)));

    await tx.insert(judgeInvites).values({
      id: inviteId,
      eventId,
      judgeId,
      tokenHash,
      expiresAt,
      createdBy: owned.uid!,
    });
  });

  logger.info(
    {
      event: "judge.invite_reissued",
      eventId,
      judgeId,
      inviteId,
      actorId: owned.uid,
      requestId: owned.meta?.requestId,
    },
    "Judge invite reissued",
  );

  return {
    success: true,
    inviteId,
    invitePath: `/invite/${token}`,
    expiresAt: expiresAt.toISOString(),
  };
}

/**
 * Approve a pending judge who enrolled via the shared event QR code.
 */
export async function approveJudge(eventId: string, judgeId: string) {
  const owned = await requireOwnedEvent(eventId);
  if (!owned.uid) return { error: owned.error };

  const [updated] = await db
    .update(judges)
    .set({ status: "approved", approvedAt: new Date(), revokedAt: null })
    .where(and(eq(judges.eventId, eventId), eq(judges.id, judgeId)))
    .returning({ id: judges.id });

  if (!updated) return { error: "Judge not found" };

  logger.info(
    {
      event: "judge.approved",
      eventId,
      judgeId,
      actorId: owned.uid,
      requestId: owned.meta?.requestId,
    },
    "Pending judge approved",
  );

  return { success: true };
}

/**
 * Revoke a judge, all their active sessions, and any outstanding invites immediately.
 */
export async function revokeJudge(eventId: string, judgeId: string) {
  const owned = await requireOwnedEvent(eventId);
  if (!owned.uid) return { error: owned.error };

  const now = new Date();
  const [updated] = await db.transaction(async (tx) => {
    const res = await tx
      .update(judges)
      .set({ status: "revoked", revokedAt: now })
      .where(and(eq(judges.eventId, eventId), eq(judges.id, judgeId)))
      .returning({ id: judges.id });

    if (res.length > 0) {
      await tx
        .update(judgeSessions)
        .set({ revokedAt: now })
        .where(
          and(
            eq(judgeSessions.eventId, eventId),
            eq(judgeSessions.judgeId, judgeId),
            isNull(judgeSessions.revokedAt),
          ),
        );
      await tx
        .update(judgeInvites)
        .set({ revokedAt: now })
        .where(
          and(
            eq(judgeInvites.eventId, eventId),
            eq(judgeInvites.judgeId, judgeId),
            isNull(judgeInvites.revokedAt),
          ),
        );
    }
    return res;
  });

  if (!updated) return { error: "Judge not found" };

  logger.info(
    {
      event: "judge.revoked",
      eventId,
      judgeId,
      actorId: owned.uid,
      requestId: owned.meta?.requestId,
    },
    "Judge and active sessions revoked",
  );

  return { success: true };
}

/**
 * Rotate the shared event QR token (256-bit CSPRNG, only SHA-256 digest stored).
 * Retires previous shared QR link immediately.
 */
export async function rotateSharedQrToken(eventId: string) {
  const owned = await requireOwnedEvent(eventId);
  if (!owned.uid) return { error: owned.error };

  const { token, tokenHash } = generateOpaqueToken();
  const [updated] = await db
    .update(events)
    .set({
      qrToken: `rot_${nanoid(16)}`, // Placeholder — raw shared token is NOT stored
      qrTokenHash: tokenHash,
      qrTokenExpiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      qrTokenRevokedAt: null,
    })
    .where(and(eq(events.id, eventId), eq(events.adminUid, owned.uid)))
    .returning({ id: events.id });

  if (!updated) return { error: "Event not found or unauthorized" };
  invalidateEventCache(eventId);

  logger.info(
    { event: "event.qr_rotated", eventId, actorId: owned.uid, requestId: owned.meta?.requestId },
    "Shared event QR token rotated",
  );

  return { success: true, enrollmentPath: `/score/${token}` };
}

/**
 * Explicit owner-controlled scoring pause independent of hiding results or rotating invites.
 */
export async function setScoringPaused(eventId: string, paused: boolean) {
  const owned = await requireOwnedEvent(eventId);
  if (!owned.uid) return { error: owned.error };

  if (typeof paused !== "boolean") return { error: "Invalid pause flag" };

  const [updated] = await db
    .update(events)
    .set({ scoringPaused: paused })
    .where(and(eq(events.id, eventId), eq(events.adminUid, owned.uid)))
    .returning({ id: events.id });

  if (!updated) return { error: "Event not found or unauthorized" };
  invalidateEventCache(eventId);

  logger.info(
    {
      event: paused ? "event.scoring_paused" : "event.scoring_resumed",
      eventId,
      actorId: owned.uid,
      requestId: owned.meta?.requestId,
    },
    paused ? "Event scoring paused" : "Event scoring resumed",
  );

  return { success: true, scoringPaused: paused };
}

/**
 * Atomically redeem an individual judge invitation ONLY on explicit user confirmation
 * (never on link preview GET). Concurrent redemptions allow exactly one winner (F-15).
 */
export async function redeemJudgeInvite(rawInviteToken: string) {
  const meta = await getRequestMeta();
  const rl = await checkRateLimit("enroll_ip", meta.ipKey, meta);
  if (!rl.allowed) return { error: rateLimitErrorMessage(rl) };

  const parsed = redeemInviteSchema.safeParse({ inviteToken: rawInviteToken });
  if (!parsed.success) return { error: "Invalid invitation link" };

  const tokenHash = hashToken(parsed.data.inviteToken);
  const now = new Date();
  const sessionExpiresAt = new Date(now.getTime() + JUDGE_SESSION_TTL_SEC * 1000);
  const session = generateOpaqueToken();

  try {
    const result = await db.transaction(async (tx) => {
      // Atomic conditional update guarantees single-use redemption even under race
      const [claimed] = await tx
        .update(judgeInvites)
        .set({ redeemedAt: now })
        .where(
          and(
            eq(judgeInvites.tokenHash, tokenHash),
            isNull(judgeInvites.redeemedAt),
            isNull(judgeInvites.revokedAt),
            gt(judgeInvites.expiresAt, now),
          ),
        )
        .returning({
          eventId: judgeInvites.eventId,
          judgeId: judgeInvites.judgeId,
        });

      if (!claimed) return null;

      const [judge] = await tx
        .select({ status: judges.status, displayName: judges.displayName })
        .from(judges)
        .where(eq(judges.id, claimed.judgeId))
        .limit(1);

      if (!judge || judge.status !== "approved") return null;

      await tx.insert(judgeSessions).values({
        tokenHash: session.tokenHash,
        eventId: claimed.eventId,
        judgeId: claimed.judgeId,
        expiresAt: sessionExpiresAt,
      });

      return {
        eventId: claimed.eventId,
        judgeId: claimed.judgeId,
        displayName: judge.displayName,
      };
    });

    if (!result) {
      logger.warn(
        { event: "judge.invite_redeem_rejected", ip: meta.ip ?? undefined, requestId: meta.requestId },
        "Judge invite redemption rejected",
      );
      return { error: "This invitation is invalid, expired, revoked, or already used." };
    }

    await setJudgeSessionCookie(result.eventId, session.token);

    logger.info(
      {
        event: "judge.invite_redeemed",
        eventId: result.eventId,
        judgeId: result.judgeId,
        requestId: meta.requestId,
      },
      "Judge invite redeemed",
    );

    return {
      success: true,
      eventId: result.eventId,
      judgeId: result.judgeId,
      redirectPath: `/score/${result.eventId}`,
    };
  } catch (err) {
    logger.error(
      { event: "judge.invite_redeem_error", requestId: meta.requestId, err: scrubErrorMessage(err) },
      "Failed to redeem judge invite",
    );
    return { error: "Could not redeem invitation right now. Please try again." };
  }
}

/**
 * Shared event QR enrollment opens a PENDING judge record requiring owner approval
 * before any score writes are permitted (score_integrity_contract).
 */
export async function requestSharedQrEnrollment(input: {
  qrToken: string;
  displayName: string;
}) {
  const meta = await getRequestMeta();
  const rl = await checkRateLimit("enroll_ip", meta.ipKey, meta);
  if (!rl.allowed) return { error: rateLimitErrorMessage(rl) };

  const parsed = sharedEnrollmentSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message || "Invalid enrollment request" };
  }

  const candidateHash = hashToken(parsed.data.qrToken);
  const now = new Date();

  const [eventRow] = await db
    .select({
      id: events.id,
      qrTokenExpiresAt: events.qrTokenExpiresAt,
      qrTokenRevokedAt: events.qrTokenRevokedAt,
    })
    .from(events)
    .where(eq(events.qrTokenHash, candidateHash))
    .limit(1);

  if (
    !eventRow ||
    eventRow.qrTokenRevokedAt ||
    (eventRow.qrTokenExpiresAt && eventRow.qrTokenExpiresAt <= now)
  ) {
    return { error: "This event QR code is invalid or expired." };
  }

  const judgeId = `j_${nanoid(12)}`;
  const session = generateOpaqueToken();
  const sessionExpiresAt = new Date(now.getTime() + JUDGE_SESSION_TTL_SEC * 1000);

  await db.transaction(async (tx) => {
    await tx.insert(judges).values({
      id: judgeId,
      eventId: eventRow.id,
      displayName: parsed.data.displayName,
      status: "pending", // Owner MUST approve before scoring is allowed!
      source: "shared_qr",
    });

    await tx.insert(judgeSessions).values({
      tokenHash: session.tokenHash,
      eventId: eventRow.id,
      judgeId,
      expiresAt: sessionExpiresAt,
    });
  });

  await setJudgeSessionCookie(eventRow.id, session.token);

  logger.info(
    {
      event: "judge.enrollment_pending",
      eventId: eventRow.id,
      judgeId,
      requestId: meta.requestId,
    },
    "Shared QR judge enrollment submitted for owner approval",
  );

  return {
    success: true,
    eventId: eventRow.id,
    judgeId,
    status: "pending" as const,
    redirectPath: `/score/${eventRow.id}`,
  };
}

export async function createJudgeAccount(input: {
  eventId: string;
  displayName: string;
  username: string;
  password: string;
  assignedStageIds?: string[];
  assignedPanelIds?: string[];
}) {
  const parsed = createJudgeAccountSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message || "Invalid input" };
  }

  const owned = await requireOwnedEvent(parsed.data.eventId);
  if (!owned.uid || !owned.eventRow) return { error: owned.error };

  const uniquePanelIds = Array.from(new Set(parsed.data.assignedPanelIds));
  let validPanels: { id: string; trackId: string }[] = [];
  if (uniquePanelIds.length > 0) {
    validPanels = await db
      .select({ id: panels.id, trackId: panels.trackId })
      .from(panels)
      .where(
        and(eq(panels.eventId, parsed.data.eventId), inArray(panels.id, uniquePanelIds)),
      );
    if (validPanels.length !== uniquePanelIds.length) {
      return { error: "One or more selected panels do not belong to this event." };
    }
  }

  const [existing] = await db
    .select({ id: judges.id })
    .from(judges)
    .where(
      and(
        eq(judges.eventId, parsed.data.eventId),
        eq(judges.username, parsed.data.username),
      ),
    )
    .limit(1);

  if (existing) {
    return { error: "A jury account with that username already exists for this event." };
  }

  let passwordHash: string;
  try {
    passwordHash = await runWithScryptBudget(() =>
      hashPassword(parsed.data.password),
    );
  } catch (err) {
    if (err instanceof Error && err.message === "SCRYPT_BUSY") {
      return { error: "Server is busy. Please retry in a second." };
    }
    logger.error(
      { event: "judge.account_hash_error", eventId: parsed.data.eventId, err: scrubErrorMessage(err) },
      "Failed to hash judge password",
    );
    return { error: "Could not create jury account." };
  }

  const judgeId = `j_${nanoid(12)}`;
  const now = new Date();

  try {
    await db.transaction(async (tx) => {
      await tx.insert(judges).values({
        id: judgeId,
        eventId: parsed.data.eventId,
        displayName: parsed.data.displayName,
        username: parsed.data.username,
        passwordHash,
        status: "approved",
        assignedStageIds: parsed.data.assignedStageIds,
        source: "account",
        approvedAt: now,
      });

      if (validPanels.length > 0) {
        await tx.insert(judgePanelAssignments).values(
          validPanels.map((p) => ({
            eventId: parsed.data.eventId,
            judgeId,
            trackId: p.trackId,
            panelId: p.id,
          })),
        );
      }
    });
  } catch (err) {
    const pgCode = (err as { code?: string; cause?: { code?: string } })?.code ||
      (err as { cause?: { code?: string } })?.cause?.code;
    if (pgCode === "23505") {
      return { error: "A jury account with that username already exists for this event." };
    }
    logger.error(
      { event: "judge.account_create_error", eventId: parsed.data.eventId, err: scrubErrorMessage(err) },
      "Failed to insert jury account",
    );
    return { error: "Could not create jury account." };
  }

  logger.info(
    {
      event: "judge.account_created",
      eventId: parsed.data.eventId,
      judgeId,
      actorId: owned.uid,
      requestId: owned.meta?.requestId,
    },
    "Jury account created",
  );

  return {
    success: true,
    judgeId,
    username: parsed.data.username,
    displayName: parsed.data.displayName,
    loginPath: `/score/${parsed.data.eventId}`,
  };
}

/**
 * Set or reset a judge's password (also revokes prior active sessions without touching scores).
 */
export async function resetJudgePassword(input: {
  eventId: string;
  judgeId: string;
  password: string;
  username?: string;
}) {
  const parsed = resetJudgePasswordSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message || "Invalid input" };
  }

  const owned = await requireOwnedEvent(parsed.data.eventId);
  if (!owned.uid) return { error: owned.error };

  let normalizedUsername: string | undefined;
  if (input.username !== undefined && input.username.trim() !== "") {
    const uCheck = judgeUsernameSchema.safeParse(input.username);
    if (!uCheck.success) {
      return { error: uCheck.error.issues[0]?.message || "Invalid username" };
    }
    normalizedUsername = uCheck.data;
  }

  const [judge] = await db
    .select({ id: judges.id, username: judges.username })
    .from(judges)
    .where(
      and(
        eq(judges.eventId, parsed.data.eventId),
        eq(judges.id, parsed.data.judgeId),
      ),
    )
    .limit(1);

  if (!judge) return { error: "Judge not found" };
  if (!judge.username && !normalizedUsername) {
    return { error: "Please set a username before assigning a password." };
  }

  let passwordHash: string;
  try {
    passwordHash = await runWithScryptBudget(() =>
      hashPassword(parsed.data.password),
    );
  } catch (err) {
    if (err instanceof Error && err.message === "SCRYPT_BUSY") {
      return { error: "Server is busy. Please retry in a second." };
    }
    return { error: "Could not reset password." };
  }

  const now = new Date();
  try {
    await db.transaction(async (tx) => {
      await tx
        .update(judges)
        .set({
          ...(normalizedUsername ? { username: normalizedUsername } : {}),
          passwordHash,
          status: "approved",
          revokedAt: null,
          approvedAt: now,
        })
        .where(
          and(
            eq(judges.eventId, parsed.data.eventId),
            eq(judges.id, parsed.data.judgeId),
          ),
        );

      // Force old devices to sign in again with the new password (scores remain untouched)
      await tx
        .update(judgeSessions)
        .set({ revokedAt: now })
        .where(
          and(
            eq(judgeSessions.eventId, parsed.data.eventId),
            eq(judgeSessions.judgeId, parsed.data.judgeId),
            isNull(judgeSessions.revokedAt),
          ),
        );
    });
  } catch (err) {
    const pgCode = (err as { code?: string; cause?: { code?: string } })?.code ||
      (err as { cause?: { code?: string } })?.cause?.code;
    if (pgCode === "23505") {
      return { error: "That username is already used by another judge in this event." };
    }
    return { error: "Could not reset password." };
  }

  logger.info(
    {
      event: "judge.password_reset",
      eventId: parsed.data.eventId,
      judgeId: parsed.data.judgeId,
      actorId: owned.uid,
      requestId: owned.meta?.requestId,
    },
    "Judge password reset and prior sessions revoked",
  );

  return {
    success: true,
    username: normalizedUsername ?? judge.username ?? undefined,
  };
}

/**
 * Multi-device jury sign-in bound strictly to (eventId, username, password).
 * Creates an opaque server-side session cookie linked to the judge's stable DB `id`.
 */
export async function loginJudgeWithPassword(input: {
  eventId: string;
  username: string;
  password: string;
}) {
  const meta = await getRequestMeta();
  const ipRl = await checkRateLimit("login_ip", meta.ipKey, meta);
  if (!ipRl.allowed) {
    return { error: rateLimitErrorMessage(ipRl) };
  }

  const parsed = judgeLoginSchema.safeParse(input);
  if (!parsed.success) {
    return { error: "Invalid username or password." };
  }

  const acctRl = await checkRateLimit(
    "login_account",
    `j:${parsed.data.eventId}:${parsed.data.username}`,
    meta,
  );
  if (!acctRl.allowed) {
    return { error: rateLimitErrorMessage(acctRl) };
  }

  const [judge] = await db
    .select({
      id: judges.id,
      eventId: judges.eventId,
      displayName: judges.displayName,
      passwordHash: judges.passwordHash,
      status: judges.status,
      revokedAt: judges.revokedAt,
    })
    .from(judges)
    .where(
      and(
        eq(judges.eventId, parsed.data.eventId),
        eq(judges.username, parsed.data.username),
      ),
    )
    .limit(1);

  const hashToVerify = judge?.passwordHash ?? (await getDummyPasswordHash());
  let valid = false;
  try {
    valid = await runWithScryptBudget(() =>
      verifyPassword(parsed.data.password, hashToVerify),
    );
  } catch (err) {
    if (err instanceof Error && err.message === "SCRYPT_BUSY") {
      return { error: "Server is busy. Please retry in a few seconds." };
    }
    return { error: "Unable to sign in right now." };
  }

  if (
    !judge ||
    !judge.passwordHash ||
    !valid ||
    judge.status !== "approved" ||
    judge.revokedAt !== null
  ) {
    logger.warn(
      {
        event: "judge.account_login_failed",
        eventId: parsed.data.eventId,
        requestId: meta.requestId,
      },
      "Failed jury sign-in attempt",
    );
    return { error: "Invalid username or password." };
  }

  const session = generateOpaqueToken();
  const expiresAt = new Date(Date.now() + JUDGE_SESSION_TTL_SEC * 1000);

  await db.insert(judgeSessions).values({
    tokenHash: session.tokenHash,
    eventId: judge.eventId,
    judgeId: judge.id,
    expiresAt,
  });

  await setJudgeSessionCookie(judge.eventId, session.token);

  logger.info(
    {
      event: "judge.account_login",
      eventId: judge.eventId,
      judgeId: judge.id,
      requestId: meta.requestId,
    },
    "Jury member signed in with credentials",
  );

  return {
    success: true,
    judgeId: judge.id,
    displayName: judge.displayName,
    redirectPath: `/score/${judge.eventId}`,
  };
}

export async function judgeSignOut(eventId: string) {
  await revokeCurrentJudgeSession(eventId);
  await clearJudgeSessionCookie(eventId);
  return { success: true };
}

export async function listEventJudges(eventId: string) {
  const owned = await requireOwnedEvent(eventId);
  if (!owned.uid) return { error: owned.error, judges: [] };

  const [rows, assignmentRows] = await Promise.all([
    db
      .select({
        id: judges.id,
        displayName: judges.displayName,
        username: judges.username,
        hasPassword: judges.passwordHash,
        status: judges.status,
        source: judges.source,
        assignedStageIds: judges.assignedStageIds,
        createdAt: judges.createdAt,
        approvedAt: judges.approvedAt,
        revokedAt: judges.revokedAt,
      })
      .from(judges)
      .where(eq(judges.eventId, eventId))
      .orderBy(desc(judges.createdAt)),
    db
      .select({
        judgeId: judgePanelAssignments.judgeId,
        trackId: judgePanelAssignments.trackId,
        panelId: judgePanelAssignments.panelId,
      })
      .from(judgePanelAssignments)
      .where(eq(judgePanelAssignments.eventId, eventId)),
  ]);

  const panelIdsByJudge = new Map<string, string[]>();
  const trackIdsByJudge = new Map<string, Set<string>>();
  for (const a of assignmentRows) {
    const pList = panelIdsByJudge.get(a.judgeId) || [];
    pList.push(a.panelId);
    panelIdsByJudge.set(a.judgeId, pList);
    const tSet = trackIdsByJudge.get(a.judgeId) || new Set<string>();
    tSet.add(a.trackId);
    trackIdsByJudge.set(a.judgeId, tSet);
  }

  return {
    judges: rows.map((r) => ({
      id: r.id,
      displayName: r.displayName,
      username: r.username,
      hasPassword: Boolean(r.hasPassword),
      status: r.status,
      source: r.source,
      assignedStageIds: r.assignedStageIds,
      assignedPanelIds: panelIdsByJudge.get(r.id) || [],
      assignedTrackIds: Array.from(trackIdsByJudge.get(r.id) || []),
      createdAt: r.createdAt.toISOString(),
      approvedAt: r.approvedAt?.toISOString() ?? null,
      revokedAt: r.revokedAt?.toISOString() ?? null,
    })),
  };
}
