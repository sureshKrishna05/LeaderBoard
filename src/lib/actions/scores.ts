"use server";

import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "@/db";
import {
  events,
  judgePanelAssignments,
  panels,
  participants,
  scoreOperations,
  scoreOutbox,
  scoreRevisions,
  scores,
  type ScoreSnapshotValue,
} from "@/db/schema";
import {
  adminCorrectionSchema,
  MAX_SCORE_TOTAL,
  noShowSchema,
  scoreSchema,
  type Stage,
} from "@/lib/schemas";
import { getSessionUid } from "@/lib/actions/auth";
import { getVerifiedJudgeSession } from "@/lib/judge-auth";
import {
  checkRateLimit,
  getRequestMeta,
  rateLimitErrorMessage,
} from "@/lib/rate-limit";
import { dispatchOutboxMessage } from "@/lib/outbox";
import { invalidatePublicSnapshot } from "@/lib/queries";
import { hashCanonicalRequest } from "@/lib/tokens";
import { logger, scrubErrorMessage } from "@/lib/logger";
import { recordScoreSubmission } from "@/lib/metrics";

export interface ScoreActionResponse {
  success?: boolean;
  error?: string;
  code?:
    | "UNAUTHORIZED"
    | "PAUSED"
    | "CONFLICT"
    | "IDEMPOTENCY_MISMATCH"
    | "RATE_LIMITED"
    | "UNAVAILABLE"
    | "INVALID";
  scoreId?: string;
  revision?: number;
  total?: number;
  noShow?: boolean;
  replayed?: boolean;
}

function validateAndComputeStageScores(
  stageList: Stage[],
  stageId: string,
  assignedStageIds: string[],
  inputCriteria: Record<string, number>,
): { ok: true; normalized: Record<string, number>; total: number } | { ok: false; error: string } {
  if (!stageList || stageList.length === 0) {
    return { ok: false, error: "Scoring stages have not been configured yet." };
  }

  const stage = stageList.find((s) => s.id === stageId);
  if (!stage || !stage.enabled) {
    return { ok: false, error: "Selected stage is not open for scoring." };
  }

  if (assignedStageIds.length > 0 && !assignedStageIds.includes(stageId)) {
    return { ok: false, error: "You are not assigned to score this stage." };
  }

  if (!stage.criteria || stage.criteria.length === 0) {
    return { ok: false, error: "This stage has no criteria configured." };
  }

  const allowedIds = new Set(stage.criteria.map((c) => c.id));
  for (const suppliedKey of Object.keys(inputCriteria)) {
    if (!allowedIds.has(suppliedKey)) {
      return { ok: false, error: "Unknown scoring criterion submitted." };
    }
  }

  const normalized: Record<string, number> = Object.create(null);
  let total = 0;

  for (const criterion of stage.criteria) {
    if (!(criterion.id in inputCriteria)) {
      return { ok: false, error: `Missing score for criterion "${criterion.name}".` };
    }
    const raw = inputCriteria[criterion.id];
    if (
      typeof raw !== "number" ||
      !Number.isInteger(raw) ||
      !Number.isFinite(raw) ||
      raw < 0 ||
      raw > criterion.maxPoints
    ) {
      return {
        ok: false,
        error: `Score for "${criterion.name}" must be an integer between 0 and ${criterion.maxPoints}.`,
      };
    }
    normalized[criterion.id] = raw;
    total += raw;
  }

  if (!Number.isSafeInteger(total) || total < 0 || total > MAX_SCORE_TOTAL) {
    return { ok: false, error: "Calculated total exceeds permitted bounds." };
  }

  return { ok: true, normalized: { ...normalized }, total };
}

function makeScoreId(
  eventId: string,
  judgeId: string,
  stageId: string,
  participantId: string,
): string {
  return `${eventId}:${judgeId}:${stageId}:${participantId}`;
}

async function executeJudgeScoreMutation(params: {
  action: "score" | "noshow";
  eventId: string;
  participantId: string;
  stageId: string;
  criteriaScores: Record<string, number>;
  feedback: string;
  operationId: string;
  expectedRevision?: number;
}): Promise<ScoreActionResponse> {
  const meta = await getRequestMeta();

  // 1. Coarse shared-IP budget BEFORE any DB lookup (prevents Redis OOM from fake eventIds — F-03)
  const ipRl = await checkRateLimit("score_ip_coarse", meta.ipKey, meta);
  if (!ipRl.allowed) {
    return {
      error: rateLimitErrorMessage(ipRl),
      code: ipRl.status === "unavailable" ? "UNAVAILABLE" : "RATE_LIMITED",
    };
  }

  // 2. Verify opaque event-bound judge session exclusively from HttpOnly cookie (F-01)
  const judge = await getVerifiedJudgeSession(params.eventId);
  if (!judge) {
    logger.warn(
      {
        event: "score.unauthorized",
        eventId: params.eventId,
        ip: meta.ip ?? undefined,
        requestId: meta.requestId,
      },
      "Rejected unauthenticated or revoked judge score attempt",
    );
    return {
      error: "Your judge session is missing, pending approval, expired, or revoked.",
      code: "UNAUTHORIZED",
    };
  }

  // 3. Per-verified-judge rate limit (safe under shared venue Wi-Fi NAT — F-03)
  const judgeRl = await checkRateLimit(
    "score_judge",
    `${judge.eventId}:${judge.judgeId}`,
    meta,
  );
  if (!judgeRl.allowed) {
    return {
      error: rateLimitErrorMessage(judgeRl),
      code: judgeRl.status === "unavailable" ? "UNAVAILABLE" : "RATE_LIMITED",
    };
  }

  const actorKey = `judge:${judge.judgeId}`;
  const requestHash = hashCanonicalRequest({
    action: params.action,
    eventId: params.eventId,
    participantId: params.participantId,
    stageId: params.stageId,
    criteriaScores: params.criteriaScores,
    feedback: params.feedback,
    expectedRevision: params.expectedRevision ?? null,
  });

  try {
    const txResult = await db.transaction(async (tx): Promise<{
  response: ScoreActionResponse;
  outboxMsg: {
    outboxId: number;
    eventId: string;
    visibilityVersion: number;
    payloadType: "score_upsert";
    payload: Record<string, unknown>;
  } | null;
}> => {
      // Idempotency replay / mismatch check scoped to verified actor
      const [existingOp] = await tx
        .select()
        .from(scoreOperations)
        .where(
          and(
            eq(scoreOperations.actorKey, actorKey),
            eq(scoreOperations.operationId, params.operationId),
          ),
        )
        .limit(1);

      if (existingOp) {
        if (existingOp.requestHash !== requestHash) {
          return {
            response: {
              error: "Operation ID was already used with a different payload.",
              code: "IDEMPOTENCY_MISMATCH" as const,
            },
            outboxMsg: null,
          };
        }
        return {
          response: {
            ...(existingOp.responseJson as ScoreActionResponse),
            replayed: true,
          },
          outboxMsg: null,
        };
      }

      // Lock event row to serialize pause/visibility checks cleanly
      const [eventRow] = await tx
        .select({
          id: events.id,
          status: events.status,
          scoringPaused: events.scoringPaused,
          leaderboardMode: events.leaderboardMode,
          visibilityVersion: events.visibilityVersion,
          stages: events.stages,
        })
        .from(events)
        .where(eq(events.id, params.eventId))
        .for("share");

      if (!eventRow || eventRow.status !== "active") {
        return {
          response: { error: "Event is not active.", code: "INVALID" as const },
          outboxMsg: null,
        };
      }

      if (eventRow.scoringPaused) {
        return {
          response: {
            error: "Scoring is currently paused by the event organizer. Your draft is preserved.",
            code: "PAUSED" as const,
          },
          outboxMsg: null,
        };
      }

      const [participantRow] = await tx
        .select({
          id: participants.id,
          trackId: participants.trackId,
          panelId: participants.panelId,
        })
        .from(participants)
        .where(
          and(
            eq(participants.eventId, params.eventId),
            eq(participants.id, params.participantId),
          ),
        )
        .limit(1);

      if (!participantRow) {
        return {
          response: { error: "Participant not found in this event.", code: "INVALID" as const },
          outboxMsg: null,
        };
      }

      // Admin-assigned panel access guard (locked to currently assigned panels)
      const [assignedRows, eventPanelCheck] = await Promise.all([
        tx
          .select({ panelId: judgePanelAssignments.panelId })
          .from(judgePanelAssignments)
          .where(
            and(
              eq(judgePanelAssignments.eventId, params.eventId),
              eq(judgePanelAssignments.judgeId, judge.judgeId),
            ),
          ),
        tx
          .select({ id: panels.id })
          .from(panels)
          .where(eq(panels.eventId, params.eventId))
          .limit(1),
      ]);

      if (assignedRows.length > 0) {
        const allowedPanelIds = new Set(assignedRows.map((r) => r.panelId));
        if (!participantRow.panelId || !allowedPanelIds.has(participantRow.panelId)) {
          return {
            response: {
              error: "This participant is not in your currently assigned panel.",
              code: "UNAUTHORIZED" as const,
            },
            outboxMsg: null,
          };
        }
      } else if (eventPanelCheck.length > 0) {
        return {
          response: {
            error: "You have not been assigned to a panel yet. Please contact the organizer.",
            code: "UNAUTHORIZED" as const,
          },
          outboxMsg: null,
        };
      }

      const stageList = eventRow.stages ?? [];
      let normalizedCriteria: Record<string, number> = {};
      let total = 0;
      const isNoShow = params.action === "noshow";

      if (isNoShow) {
        if (!stageList.length) {
          return {
            response: { error: "Scoring stages have not been configured yet.", code: "INVALID" as const },
            outboxMsg: null,
          };
        }
        const stage = stageList.find((s) => s.id === params.stageId);
        if (!stage || !stage.enabled) {
          return {
            response: { error: "Selected stage is not open for scoring.", code: "INVALID" as const },
            outboxMsg: null,
          };
        }
        if (
          judge.assignedStageIds.length > 0 &&
          !judge.assignedStageIds.includes(params.stageId)
        ) {
          return {
            response: { error: "You are not assigned to this stage.", code: "UNAUTHORIZED" as const },
            outboxMsg: null,
          };
        }
      } else {
        const checked = validateAndComputeStageScores(
          stageList,
          params.stageId,
          judge.assignedStageIds,
          params.criteriaScores,
        );
        if (!checked.ok) {
          return {
            response: { error: checked.error, code: "INVALID" as const },
            outboxMsg: null,
          };
        }
        normalizedCriteria = checked.normalized;
        total = checked.total;
      }

      // Lock existing score row (if any) for optimistic concurrency check
      const [existingScore] = await tx
        .select()
        .from(scores)
        .where(
          and(
            eq(scores.eventId, params.eventId),
            eq(scores.judgeId, judge.judgeId),
            eq(scores.stageId, params.stageId),
            eq(scores.participantId, params.participantId),
          ),
        )
        .for("update");

      if (existingScore) {
        if (
          params.expectedRevision === undefined ||
          existingScore.revision !== params.expectedRevision
        ) {
          return {
            response: {
              error: `Score was updated elsewhere (current revision ${existingScore.revision}). Refresh or confirm overwrite—your draft is preserved.`,
              code: "CONFLICT" as const,
              revision: existingScore.revision,
            },
            outboxMsg: null,
          };
        }
      }

      const now = new Date();
      const scoreId =
        existingScore?.id ??
        makeScoreId(
          params.eventId,
          judge.judgeId,
          params.stageId,
          params.participantId,
        );
      const nextRevision = existingScore ? existingScore.revision + 1 : 1;

      const priorValue: ScoreSnapshotValue | null = existingScore
        ? {
            criteriaScores: existingScore.criteriaScores,
            feedback: existingScore.feedback,
            total: existingScore.total,
            noShow: existingScore.noShow,
          }
        : null;

      const newValue: ScoreSnapshotValue = {
        criteriaScores: normalizedCriteria,
        feedback: isNoShow ? "" : params.feedback,
        total,
        noShow: isNoShow,
      };

      if (existingScore) {
        await tx
          .update(scores)
          .set({
            judgeName: judge.displayName,
            criteriaScores: newValue.criteriaScores,
            feedback: newValue.feedback,
            total: newValue.total,
            noShow: newValue.noShow,
            revision: nextRevision,
            submittedAt: now,
          })
          .where(eq(scores.id, scoreId));
      } else {
        await tx.insert(scores).values({
          id: scoreId,
          eventId: params.eventId,
          participantId: params.participantId,
          judgeId: judge.judgeId,
          judgeName: judge.displayName,
          stageId: params.stageId,
          criteriaScores: newValue.criteriaScores,
          feedback: newValue.feedback,
          total: newValue.total,
          noShow: newValue.noShow,
          revision: nextRevision,
          submittedAt: now,
        });
      }

      await tx.insert(scoreRevisions).values({
        id: `rev_${nanoid(14)}`,
        scoreId,
        eventId: params.eventId,
        participantId: params.participantId,
        judgeId: judge.judgeId,
        stageId: params.stageId,
        revision: nextRevision,
        action: isNoShow ? "noshow" : existingScore ? "update" : "create",
        actorType: "judge",
        actorId: judge.judgeId,
        reason: "",
        priorValue,
        newValue,
      });

      const response: ScoreActionResponse = {
        success: true,
        scoreId,
        revision: nextRevision,
        total: newValue.total,
        noShow: newValue.noShow,
      };

      await tx.insert(scoreOperations).values({
        actorKey,
        operationId: params.operationId,
        eventId: params.eventId,
        requestHash,
        responseJson: response as Record<string, unknown>,
      });

      const outboxPayload = {
        score: {
          id: scoreId,
          participantId: params.participantId,
          judgeId: judge.judgeId,
          judgeName: judge.displayName,
          stageId: params.stageId,
          criteriaScores: newValue.criteriaScores,
          // Private feedback is kept out of real-time public broadcast payloads
          feedback: "",
          total: newValue.total,
          noShow: newValue.noShow,
          revision: nextRevision,
          submittedAt: now.toISOString(),
        },
        leaderboardMode: eventRow.leaderboardMode,
      };

      const [outbox] = await tx
        .insert(scoreOutbox)
        .values({
          eventId: params.eventId,
          visibilityVersion: eventRow.visibilityVersion,
          payloadType: "score_upsert",
          payload: outboxPayload,
        })
        .returning({ id: scoreOutbox.id });

      return {
        response,
        outboxMsg: {
          outboxId: outbox.id,
          eventId: params.eventId,
          visibilityVersion: eventRow.visibilityVersion,
          payloadType: "score_upsert" as const,
          payload: outboxPayload,
        },
      };
    });

    if (txResult.outboxMsg) {
      invalidatePublicSnapshot(params.eventId);
      await dispatchOutboxMessage(txResult.outboxMsg);
    }

    if (txResult.response.success) {
      recordScoreSubmission(params.action, Boolean(txResult.response.replayed));
      logger.info(
        {
          event:
            params.action === "noshow" ? "score.noshow" : "score.submitted",
          eventId: params.eventId,
          participantId: params.participantId,
          stageId: params.stageId,
          judgeId: judge.judgeId,
          scoreId: txResult.response.scoreId,
          revision: txResult.response.revision,
          isOverwrite: (txResult.response.revision ?? 1) > 1,
          total: txResult.response.total,
          replayed: txResult.response.replayed ?? false,
          ip: meta.ip ?? undefined,
          requestId: meta.requestId,
        },
        params.action === "noshow"
          ? "Participant marked no-show"
          : "Score committed",
      );
    }

    return txResult.response;
  } catch (err) {
    logger.error(
      {
        event:
          params.action === "noshow"
            ? "score.noshow_error"
            : "score.submit_error",
        eventId: params.eventId,
        participantId: params.participantId,
        judgeId: judge.judgeId,
        requestId: meta.requestId,
        err: scrubErrorMessage(err),
      },
      "Failed to commit score transaction",
    );
    return {
      error: "Failed to save score. Your draft is preserved—please retry.",
      code: "UNAVAILABLE",
    };
  }
}

export async function submitScore(data: {
  eventId: string;
  participantId: string;
  stageId: string;
  criteriaScores: Record<string, number>;
  feedback?: string;
  operationId?: string;
  expectedRevision?: number;
  judgeName?: string;
}): Promise<ScoreActionResponse> {
  const parsed = scoreSchema.safeParse(data);
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message || "Invalid score input",
      code: "INVALID",
    };
  }

  return executeJudgeScoreMutation({
    action: "score",
    eventId: parsed.data.eventId,
    participantId: parsed.data.participantId,
    stageId: parsed.data.stageId,
    criteriaScores: parsed.data.criteriaScores,
    feedback: parsed.data.feedback || "",
    operationId: parsed.data.operationId || `op_${nanoid(16)}`,
    expectedRevision: parsed.data.expectedRevision,
  });
}

export async function markNoShow(data: {
  eventId: string;
  participantId: string;
  stageId: string;
  operationId?: string;
  expectedRevision?: number;
  judgeName?: string;
}): Promise<ScoreActionResponse> {
  const parsed = noShowSchema.safeParse(data);
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message || "Invalid no-show input",
      code: "INVALID",
    };
  }

  return executeJudgeScoreMutation({
    action: "noshow",
    eventId: parsed.data.eventId,
    participantId: parsed.data.participantId,
    stageId: parsed.data.stageId,
    criteriaScores: {},
    feedback: "",
    operationId: parsed.data.operationId || `op_${nanoid(16)}`,
    expectedRevision: parsed.data.expectedRevision,
  });
}

/**
 * Administrative score correction requiring mandatory reason and expectedRevision.
 * Records append-only revision history with actorType="admin".
 */
export async function adminCorrectScore(input: {
  eventId: string;
  scoreId: string;
  criteriaScores?: Record<string, number>;
  feedback?: string;
  noShow?: boolean;
  reason: string;
  expectedRevision: number;
  operationId: string;
}): Promise<ScoreActionResponse> {
  const uid = await getSessionUid();
  if (!uid) return { error: "Not authenticated", code: "UNAUTHORIZED" };

  const meta = await getRequestMeta();
  const rl = await checkRateLimit("admin", meta.ipKey, meta);
  if (!rl.allowed) return { error: rateLimitErrorMessage(rl), code: "RATE_LIMITED" };

  const parsed = adminCorrectionSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message || "Invalid correction input", code: "INVALID" };
  }

  const actorKey = `admin:${uid}`;
  const requestHash = hashCanonicalRequest(parsed.data);

  const txResult = await db.transaction(async (tx): Promise<{
  response: ScoreActionResponse;
  outboxMsg: {
    outboxId: number;
    eventId: string;
    visibilityVersion: number;
    payloadType: "score_upsert";
    payload: Record<string, unknown>;
  } | null;
}> => {
    const [existingOp] = await tx
      .select()
      .from(scoreOperations)
      .where(
        and(
          eq(scoreOperations.actorKey, actorKey),
          eq(scoreOperations.operationId, parsed.data.operationId),
        ),
      )
      .limit(1);

    if (existingOp) {
      if (existingOp.requestHash !== requestHash) {
        return {
          response: { error: "Operation ID reused with different payload", code: "IDEMPOTENCY_MISMATCH" as const },
          outboxMsg: null,
        };
      }
      return {
        response: { ...(existingOp.responseJson as ScoreActionResponse), replayed: true },
        outboxMsg: null,
      };
    }

    const [eventRow] = await tx
      .select({
        id: events.id,
        adminUid: events.adminUid,
        stages: events.stages,
        visibilityVersion: events.visibilityVersion,
        leaderboardMode: events.leaderboardMode,
      })
      .from(events)
      .where(and(eq(events.id, parsed.data.eventId), eq(events.adminUid, uid)))
      .limit(1);

    if (!eventRow) {
      return {
        response: { error: "Event not found or unauthorized", code: "UNAUTHORIZED" as const },
        outboxMsg: null,
      };
    }

    const [existingScore] = await tx
      .select()
      .from(scores)
      .where(and(eq(scores.id, parsed.data.scoreId), eq(scores.eventId, eventRow.id)))
      .for("update");

    if (!existingScore) {
      return {
        response: { error: "Score record not found", code: "INVALID" as const },
        outboxMsg: null,
      };
    }

    if (existingScore.revision !== parsed.data.expectedRevision) {
      return {
        response: {
          error: `Revision conflict (current revision ${existingScore.revision}).`,
          code: "CONFLICT" as const,
          revision: existingScore.revision,
        },
        outboxMsg: null,
      };
    }

    const nextNoShow = parsed.data.noShow ?? existingScore.noShow;
    let nextCriteria = existingScore.criteriaScores;
    let nextTotal = existingScore.total;

    if (nextNoShow) {
      nextCriteria = {};
      nextTotal = 0;
    } else if (parsed.data.criteriaScores) {
      const checked = validateAndComputeStageScores(
        eventRow.stages ?? [],
        existingScore.stageId,
        [],
        parsed.data.criteriaScores,
      );
      if (!checked.ok) {
        return { response: { error: checked.error, code: "INVALID" as const }, outboxMsg: null };
      }
      nextCriteria = checked.normalized;
      nextTotal = checked.total;
    }

    const nextFeedback = parsed.data.feedback ?? existingScore.feedback;
    const nextRevision = existingScore.revision + 1;
    const now = new Date();

    const priorValue: ScoreSnapshotValue = {
      criteriaScores: existingScore.criteriaScores,
      feedback: existingScore.feedback,
      total: existingScore.total,
      noShow: existingScore.noShow,
    };
    const newValue: ScoreSnapshotValue = {
      criteriaScores: nextCriteria,
      feedback: nextFeedback,
      total: nextTotal,
      noShow: nextNoShow,
    };

    await tx
      .update(scores)
      .set({
        criteriaScores: nextCriteria,
        feedback: nextFeedback,
        total: nextTotal,
        noShow: nextNoShow,
        revision: nextRevision,
        submittedAt: now,
      })
      .where(eq(scores.id, existingScore.id));

    await tx.insert(scoreRevisions).values({
      id: `rev_${nanoid(14)}`,
      scoreId: existingScore.id,
      eventId: eventRow.id,
      participantId: existingScore.participantId,
      judgeId: existingScore.judgeId,
      stageId: existingScore.stageId,
      revision: nextRevision,
      action: "admin_correction",
      actorType: "admin",
      actorId: uid,
      reason: parsed.data.reason,
      priorValue,
      newValue,
    });

    const response: ScoreActionResponse = {
      success: true,
      scoreId: existingScore.id,
      revision: nextRevision,
      total: nextTotal,
      noShow: nextNoShow,
    };

    await tx.insert(scoreOperations).values({
      actorKey,
      operationId: parsed.data.operationId,
      eventId: eventRow.id,
      requestHash,
      responseJson: response as Record<string, unknown>,
    });

    const outboxPayload = {
      score: {
        id: existingScore.id,
        participantId: existingScore.participantId,
        judgeId: existingScore.judgeId,
        judgeName: existingScore.judgeName,
        stageId: existingScore.stageId,
        criteriaScores: nextCriteria,
        feedback: "",
        total: nextTotal,
        noShow: nextNoShow,
        revision: nextRevision,
        submittedAt: now.toISOString(),
      },
      leaderboardMode: eventRow.leaderboardMode,
    };

    const [outbox] = await tx
      .insert(scoreOutbox)
      .values({
        eventId: eventRow.id,
        visibilityVersion: eventRow.visibilityVersion,
        payloadType: "score_upsert",
        payload: outboxPayload,
      })
      .returning({ id: scoreOutbox.id });

    return {
      response,
      outboxMsg: {
        outboxId: outbox.id,
        eventId: eventRow.id,
        visibilityVersion: eventRow.visibilityVersion,
        payloadType: "score_upsert" as const,
        payload: outboxPayload,
      },
    };
  });

  if (txResult.outboxMsg) {
    invalidatePublicSnapshot(txResult.outboxMsg.eventId);
    await dispatchOutboxMessage(txResult.outboxMsg);
  }

  if (txResult.response.success) {
    logger.info(
      {
        event: "score.admin_correction",
        eventId: parsed.data.eventId,
        scoreId: parsed.data.scoreId,
        revision: txResult.response.revision,
        actorId: uid,
        requestId: meta.requestId,
      },
      "Admin corrected score with audit trail",
    );
  }

  return txResult.response;
}
