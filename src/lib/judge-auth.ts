import { cookies } from "next/headers";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db } from "@/db";
import { judgeSessions, judges } from "@/db/schema";
import { hashToken } from "@/lib/tokens";
import { logger, scrubErrorMessage } from "@/lib/logger";

export const JUDGE_SESSION_TTL_SEC = 60 * 60 * 12; // 12 hours (one event day)

export interface VerifiedJudgeSession {
  eventId: string;
  judgeId: string;
  displayName: string;
  assignedStageIds: string[];
  status: "approved";
  tokenHash: string;
}

export function judgeCookieName(eventId: string): string {
  const safe = eventId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
  const isProd = process.env.NODE_ENV === "production" && process.env.COOKIE_SECURE !== "false";
  return isProd ? `__Host-js_${safe}` : `js_${safe}`;
}

export async function setJudgeSessionCookie(eventId: string, rawToken: string) {
  const store = await cookies();
  const isProd = process.env.NODE_ENV === "production" && process.env.COOKIE_SECURE !== "false";
  store.set(judgeCookieName(eventId), rawToken, {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: "/",
    maxAge: JUDGE_SESSION_TTL_SEC,
  });
}

export async function clearJudgeSessionCookie(eventId: string) {
  const store = await cookies();
  store.delete(judgeCookieName(eventId));
}

export async function revokeCurrentJudgeSession(eventId: string) {
  const store = await cookies();
  const rawToken =
    store.get(judgeCookieName(eventId))?.value ??
    store.get(`js_${eventId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48)}`)?.value;
  if (rawToken) {
    const tokenHash = hashToken(rawToken);
    try {
      await db
        .update(judgeSessions)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(judgeSessions.tokenHash, tokenHash),
            eq(judgeSessions.eventId, eventId),
          ),
        );
    } catch (err) {
      logger.warn(
        { event: "judge_auth.revoke_error", eventId, err: scrubErrorMessage(err) },
        "Failed to revoke judge session row on sign-out",
      );
    }
  }
  store.delete(judgeCookieName(eventId));
}

/**
 * Resolve & verify the caller's opaque judge session bound strictly to `eventId`.
 * Checks server-side expiry, revocation on session AND judge record, and approved status.
 */
export async function getVerifiedJudgeSession(
  eventId: string,
): Promise<VerifiedJudgeSession | null> {
  const store = await cookies();
  const rawToken =
    store.get(judgeCookieName(eventId))?.value ??
    store.get(`js_${eventId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48)}`)?.value;
  if (!rawToken) return null;

  const tokenHash = hashToken(rawToken);
  const now = new Date();

  try {
    const [row] = await db
      .select({
        eventId: judgeSessions.eventId,
        judgeId: judges.id,
        displayName: judges.displayName,
        assignedStageIds: judges.assignedStageIds,
        status: judges.status,
      })
      .from(judgeSessions)
      .innerJoin(judges, eq(judges.id, judgeSessions.judgeId))
      .where(
        and(
          eq(judgeSessions.tokenHash, tokenHash),
          eq(judgeSessions.eventId, eventId),
          isNull(judgeSessions.revokedAt),
          gt(judgeSessions.expiresAt, now),
          eq(judges.eventId, eventId),
          eq(judges.status, "approved"),
          isNull(judges.revokedAt),
        ),
      )
      .limit(1);

    if (!row) return null;

    return {
      eventId: row.eventId,
      judgeId: row.judgeId,
      displayName: row.displayName,
      assignedStageIds: row.assignedStageIds ?? [],
      status: "approved",
      tokenHash,
    };
  } catch (err) {
    logger.error(
      { event: "judge_auth.verify_error", eventId, err: scrubErrorMessage(err) },
      "Failed to verify judge session",
    );
    return null;
  }
}

export async function getPendingJudgeForEvent(eventId: string): Promise<{
  judgeId: string;
  displayName: string;
  status: "pending" | "approved" | "revoked";
} | null> {
  const store = await cookies();
  const rawToken =
    store.get(judgeCookieName(eventId))?.value ??
    store.get(`js_${eventId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48)}`)?.value;
  if (!rawToken) return null;

  const tokenHash = hashToken(rawToken);
  const now = new Date();

  try {
    const [row] = await db
      .select({
        judgeId: judges.id,
        displayName: judges.displayName,
        status: judges.status,
      })
      .from(judgeSessions)
      .innerJoin(judges, eq(judges.id, judgeSessions.judgeId))
      .where(
        and(
          eq(judgeSessions.tokenHash, tokenHash),
          eq(judgeSessions.eventId, eventId),
          isNull(judgeSessions.revokedAt),
          gt(judgeSessions.expiresAt, now),
        ),
      )
      .limit(1);

    if (!row) return null;
    return {
      judgeId: row.judgeId,
      displayName: row.displayName,
      status: row.status as "pending" | "approved" | "revoked",
    };
  } catch {
    return null;
  }
}
