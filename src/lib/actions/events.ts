"use server";

import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "@/db";
import { events, panels, participants, scoreOutbox, tracks } from "@/db/schema";
import {
  bulkParticipantsSchema,
  entityIdSchema,
  eventSchema,
  leaderboardModeSchema,
  participantSchema,
  stagesArraySchema,
  updateParticipantSchema,
  type Stage,
} from "@/lib/schemas";
import { getSessionUid } from "@/lib/actions/auth";
import {
  checkRateLimit,
  getRequestMeta,
  rateLimitErrorMessage,
} from "@/lib/rate-limit";
import { dispatchOutboxMessage } from "@/lib/outbox";
import { generateOpaqueToken } from "@/lib/tokens";
import { logger } from "@/lib/logger";
import {
  invalidateEventCache,
  invalidateParticipantsCache,
  invalidatePublicSnapshot,
} from "@/lib/queries";

// Safe chunk size well under PostgreSQL's 65,535 bind-parameter limit (~12 cols/row -> 2,400 params/batch)
const BULK_INSERT_BATCH_SIZE = 200;

async function authorizeAdmin() {
  const uid = await getSessionUid();
  if (!uid) return { uid: null, meta: null, error: "Not authenticated" as const };

  const meta = await getRequestMeta();
  const rl = await checkRateLimit("admin", meta.ipKey, meta);
  if (!rl.allowed) {
    return {
      uid: null,
      meta,
      error: rateLimitErrorMessage(rl),
    };
  }
  return { uid, meta, error: null };
}

async function verifyOwnedEvent(eventId: string, uid: string) {
  const idCheck = entityIdSchema.safeParse(eventId);
  if (!idCheck.success) return null;

  const [row] = await db
    .select({ id: events.id, adminUid: events.adminUid })
    .from(events)
    .where(and(eq(events.id, idCheck.data), eq(events.adminUid, uid)))
    .limit(1);
  return row ?? null;
}

export async function createEvent(formData: FormData) {
  const auth = await authorizeAdmin();
  if (!auth.uid) return { error: auth.error };

  const parsed = eventSchema.safeParse({
    name: formData.get("name"),
    date: formData.get("date"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message || "Invalid event input" };
  }

  const id = nanoid(12);
  // 256-bit shared enrollment token (hash persisted; legacy qrToken stores non-secret placeholder)
  const { token, tokenHash } = generateOpaqueToken();
  const legacyPlaceholder = `rot_${nanoid(16)}`;

  await db.insert(events).values({
    id,
    name: parsed.data.name,
    date: parsed.data.date,
    status: "active",
    qrToken: legacyPlaceholder,
    qrTokenHash: tokenHash,
    qrTokenExpiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    adminUid: auth.uid,
    leaderboardMode: "live",
    visibilityVersion: 1,
    scoringPaused: false,
    stages: [],
  });

  logger.info(
    {
      event: "event.created",
      eventId: id,
      actorId: auth.uid,
      ip: auth.meta?.ip ?? undefined,
      requestId: auth.meta?.requestId,
    },
    "Event created",
  );

  return { id, qrToken: token };
}

export async function addParticipant(eventId: string, formData: FormData) {
  const auth = await authorizeAdmin();
  if (!auth.uid) return { error: auth.error };

  const owned = await verifyOwnedEvent(eventId, auth.uid);
  if (!owned) return { error: "Event not found or unauthorized" };

  const membersRaw = formData.get("members") as string | null;
  const members = membersRaw
    ? membersRaw
        .split(",")
        .map((m) => m.trim())
        .filter(Boolean)
    : [];
  const type =
    members.length > 0
      ? "team"
      : (formData.get("type") as string) === "team"
        ? "team"
        : "individual";

  const rawTable = formData.get("table");
  const rawLocation = formData.get("location");
  const rawTrackId = formData.get("trackId");
  const rawPanelId = formData.get("panelId");

  const parsed = participantSchema.safeParse({
    name: formData.get("name"),
    projectTitle: formData.get("projectTitle") ?? "",
    type,
    members,
    projectCategory: formData.get("projectCategory") ?? "",
    grade: formData.get("grade") ?? "",
    parentEmail: formData.get("parentEmail") ?? "",
    needsOutlet: formData.get("needsOutlet") === "true",
    table:
      rawTable !== null && String(rawTable).trim() !== ""
        ? Number(rawTable)
        : undefined,
    location:
      rawLocation !== null && String(rawLocation).trim() !== ""
        ? Number(rawLocation)
        : undefined,
    trackId:
      rawTrackId !== null && String(rawTrackId).trim() !== ""
        ? String(rawTrackId).trim()
        : null,
    panelId:
      rawPanelId !== null && String(rawPanelId).trim() !== ""
        ? String(rawPanelId).trim()
        : null,
  });

  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message || "Invalid participant input",
    };
  }

  let resolvedTrackId: string | null = parsed.data.trackId ?? null;
  const resolvedPanelId: string | null = parsed.data.panelId ?? null;
  if (resolvedPanelId) {
    const [pnl] = await db
      .select({ id: panels.id, trackId: panels.trackId })
      .from(panels)
      .where(and(eq(panels.eventId, owned.id), eq(panels.id, resolvedPanelId)))
      .limit(1);
    if (!pnl) return { error: "Selected panel does not belong to this event." };
    if (resolvedTrackId && resolvedTrackId !== pnl.trackId) {
      return { error: "Selected panel does not belong to the selected track." };
    }
    resolvedTrackId = pnl.trackId;
  } else if (resolvedTrackId) {
    const [trk] = await db
      .select({ id: tracks.id })
      .from(tracks)
      .where(and(eq(tracks.eventId, owned.id), eq(tracks.id, resolvedTrackId)))
      .limit(1);
    if (!trk) return { error: "Selected track does not belong to this event." };
  }

  const id = nanoid(12);
  await db.insert(participants).values({
    id,
    eventId: owned.id,
    trackId: resolvedTrackId,
    panelId: resolvedPanelId,
    name: parsed.data.name,
    projectTitle: parsed.data.projectTitle,
    type: parsed.data.type,
    members: parsed.data.members || [],
    projectCategory: parsed.data.projectCategory || "",
    grade: parsed.data.grade || "",
    parentEmail: parsed.data.parentEmail || "",
    needsOutlet: parsed.data.needsOutlet || false,
    tableNumber: parsed.data.table ?? null,
    locationNumber: parsed.data.location ?? null,
  });
  invalidateParticipantsCache(owned.id);

  logger.info(
    {
      event: "participant.added",
      eventId: owned.id,
      participantId: id,
      actorId: auth.uid,
      requestId: auth.meta?.requestId,
    },
    "Participant added",
  );

  return { id };
}

export async function updateParticipant(
  eventId: string,
  participantId: string,
  data: {
    name: string;
    projectTitle: string;
    grade?: string;
    type?: string;
    members?: string[];
    parentEmail?: string;
    needsOutlet?: boolean;
    projectCategory?: string;
    table?: number;
    location?: number;
    trackId?: string | null;
    panelId?: string | null;
  },
) {
  const auth = await authorizeAdmin();
  if (!auth.uid) return { error: auth.error };

  const owned = await verifyOwnedEvent(eventId, auth.uid);
  if (!owned) return { error: "Event not found or unauthorized" };

  const pidCheck = entityIdSchema.safeParse(participantId);
  if (!pidCheck.success) return { error: "Invalid participant ID" };

  const parsed = updateParticipantSchema.safeParse({
    ...data,
    type: data.type === "team" ? "team" : "individual",
  });
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message || "Invalid participant input",
    };
  }

  const trackPanelProvided =
    data.trackId !== undefined || data.panelId !== undefined;
  let resolvedTrackId: string | null = parsed.data.trackId ?? null;
  const resolvedPanelId: string | null = parsed.data.panelId ?? null;
  if (trackPanelProvided) {
    if (resolvedPanelId) {
      const [pnl] = await db
        .select({ id: panels.id, trackId: panels.trackId })
        .from(panels)
        .where(and(eq(panels.eventId, owned.id), eq(panels.id, resolvedPanelId)))
        .limit(1);
      if (!pnl) return { error: "Selected panel does not belong to this event." };
      if (resolvedTrackId && resolvedTrackId !== pnl.trackId) {
        return { error: "Selected panel does not belong to the selected track." };
      }
      resolvedTrackId = pnl.trackId;
    } else if (resolvedTrackId) {
      const [trk] = await db
        .select({ id: tracks.id })
        .from(tracks)
        .where(and(eq(tracks.eventId, owned.id), eq(tracks.id, resolvedTrackId)))
        .limit(1);
      if (!trk) return { error: "Selected track does not belong to this event." };
    }
  }

  const [updated] = await db
    .update(participants)
    .set({
      name: parsed.data.name,
      projectTitle: parsed.data.projectTitle || "",
      grade: parsed.data.grade || "",
      type: parsed.data.type || "individual",
      members: parsed.data.members || [],
      parentEmail: parsed.data.parentEmail || "",
      needsOutlet: parsed.data.needsOutlet || false,
      projectCategory: parsed.data.projectCategory || "",
      tableNumber: parsed.data.table ?? null,
      locationNumber: parsed.data.location ?? null,
      ...(trackPanelProvided
        ? { trackId: resolvedTrackId, panelId: resolvedPanelId }
        : {}),
    })
    .where(
      and(
        eq(participants.eventId, owned.id),
        eq(participants.id, pidCheck.data),
      ),
    )
    .returning({ id: participants.id });

  if (!updated) return { error: "Participant not found" };
  invalidateParticipantsCache(owned.id);

  return { success: true };
}

export async function deleteParticipant(
  eventId: string,
  participantId: string,
) {
  const auth = await authorizeAdmin();
  if (!auth.uid) return { error: auth.error };

  const owned = await verifyOwnedEvent(eventId, auth.uid);
  if (!owned) return { error: "Event not found or unauthorized" };

  const pidCheck = entityIdSchema.safeParse(participantId);
  if (!pidCheck.success) return { error: "Invalid participant ID" };

  const [deleted] = await db
    .delete(participants)
    .where(
      and(
        eq(participants.eventId, owned.id),
        eq(participants.id, pidCheck.data),
      ),
    )
    .returning({ id: participants.id });

  if (!deleted) return { error: "Participant not found" };
  invalidateParticipantsCache(owned.id);

  logger.info(
    {
      event: "participant.deleted",
      eventId: owned.id,
      participantId: pidCheck.data,
      actorId: auth.uid,
      requestId: auth.meta?.requestId,
    },
    "Participant deleted",
  );

  return { success: true };
}

export async function deleteEvent(eventId: string) {
  const auth = await authorizeAdmin();
  if (!auth.uid) return { error: auth.error };

  const owned = await verifyOwnedEvent(eventId, auth.uid);
  if (!owned) return { error: "Event not found or unauthorized" };

  const [deleted] = await db
    .delete(events)
    .where(and(eq(events.id, owned.id), eq(events.adminUid, auth.uid)))
    .returning({ id: events.id });

  if (!deleted) return { error: "Event not found" };

  logger.info(
    {
      event: "event.deleted",
      eventId: owned.id,
      actorId: auth.uid,
      requestId: auth.meta?.requestId,
    },
    "Event deleted",
  );

  return { success: true };
}

/**
 * Serialize visibility changes with publication via `visibilityVersion` increment
 * and a transactional `visibility_change` outbox entry so connected public SSE
 * streams terminate immediately on hide (F-05).
 */
export async function updateLeaderboardMode(
  eventId: string,
  mode: "hidden" | "live" | "revealed",
) {
  const auth = await authorizeAdmin();
  if (!auth.uid) return { error: auth.error };

  const modeParsed = leaderboardModeSchema.safeParse(mode);
  if (!modeParsed.success) {
    return { error: "Invalid leaderboard mode" };
  }

  const owned = await verifyOwnedEvent(eventId, auth.uid);
  if (!owned) return { error: "Event not found or unauthorized" };

  const outboxMsg = await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ visibilityVersion: events.visibilityVersion })
      .from(events)
      .where(and(eq(events.id, owned.id), eq(events.adminUid, auth.uid!)))
      .for("update");

    if (!current) return null;
    const nextVersion = current.visibilityVersion + 1;

    await tx
      .update(events)
      .set({
        leaderboardMode: modeParsed.data,
        visibilityVersion: nextVersion,
      })
      .where(eq(events.id, owned.id));

    const [outbox] = await tx
      .insert(scoreOutbox)
      .values({
        eventId: owned.id,
        visibilityVersion: nextVersion,
        payloadType: "visibility_change",
        payload: {
          leaderboardMode: modeParsed.data,
          visibilityVersion: nextVersion,
        },
      })
      .returning({ id: scoreOutbox.id });

    return {
      outboxId: outbox.id,
      eventId: owned.id,
      visibilityVersion: nextVersion,
      payloadType: "visibility_change" as const,
      payload: {
        leaderboardMode: modeParsed.data,
        visibilityVersion: nextVersion,
      },
    };
  });

  if (!outboxMsg) return { error: "Event not found or unauthorized" };

  invalidateEventCache(owned.id);
  invalidatePublicSnapshot(owned.id);
  await dispatchOutboxMessage(outboxMsg);

  logger.info(
    {
      event: "event.visibility_updated",
      eventId: owned.id,
      leaderboardMode: modeParsed.data,
      visibilityVersion: outboxMsg.visibilityVersion,
      actorId: auth.uid,
      requestId: auth.meta?.requestId,
    },
    "Event leaderboard visibility updated",
  );

  return {
    success: true,
    leaderboardMode: modeParsed.data,
    visibilityVersion: outboxMsg.visibilityVersion,
  };
}

/**
 * Transactional, bounded bulk participant import (F-14).
 * Validates all rows strictly before insert; chunks inserts inside one transaction
 * so a failure in a later batch rolls back completely (zero partial imports).
 */
export async function addParticipantsBulk(
  eventId: string,
  participantsData: unknown[],
) {
  const auth = await authorizeAdmin();
  if (!auth.uid) return { error: auth.error };

  const owned = await verifyOwnedEvent(eventId, auth.uid);
  if (!owned) return { error: "Event not found or unauthorized" };

  const importRl = await checkRateLimit("import", auth.meta!.ipKey, auth.meta!);
  if (!importRl.allowed) return { error: rateLimitErrorMessage(importRl) };

  const parsedArray = bulkParticipantsSchema.safeParse(participantsData);
  if (!parsedArray.success) {
    const summaryErrors = parsedArray.error.issues.slice(0, 10).map((issue) => ({
      row: typeof issue.path[0] === "number" ? issue.path[0] + 1 : undefined,
      field: issue.path.slice(1).join("."),
      message: issue.message,
    }));
    logger.warn(
      {
        event: "participants.bulk_validation_failed",
        eventId: owned.id,
        totalIssues: parsedArray.error.issues.length,
        actorId: auth.uid,
        requestId: auth.meta?.requestId,
      },
      "Bulk participant import rejected",
    );
    return {
      error:
        summaryErrors.length > 0 && summaryErrors[0].row
          ? `Validation failed (${parsedArray.error.issues.length} issue(s)); first at row ${summaryErrors[0].row}: ${summaryErrors[0].message}`
          : parsedArray.error.issues[0]?.message || "Invalid import payload",
      issues: summaryErrors,
    };
  }

  const valuesToInsert: (typeof participants.$inferInsert)[] = [];
  const results: {
    id: string;
    name: string;
    projectTitle: string;
    type: "individual" | "team";
    members: string[];
    projectCategory: string;
    registrationNumber: string;
  }[] = [];

  for (const data of parsedArray.data) {
    const id = nanoid(12);
    valuesToInsert.push({
      id,
      eventId: owned.id,
      name: data.name,
      projectTitle: data.projectTitle,
      type: data.type,
      members: data.members || [],
      projectCategory: data.projectCategory || "",
      registrationNumber: data.registrationNumber || "",
      description: data.description || "",
      summary: data.summary || "",
      grade: data.grade || "",
      parentEmail: data.parentEmail || "",
      needsOutlet: data.needsOutlet || false,
      tableNumber: data.table ?? null,
      locationNumber: data.location ?? null,
    });

    results.push({
      id,
      name: data.name,
      projectTitle: data.projectTitle,
      type: data.type,
      members: data.members || [],
      projectCategory: data.projectCategory || "",
      registrationNumber: data.registrationNumber || "",
    });
  }

  // Single atomic transaction across chunked batches
  await db.transaction(async (tx) => {
    for (let i = 0; i < valuesToInsert.length; i += BULK_INSERT_BATCH_SIZE) {
      await tx
        .insert(participants)
        .values(valuesToInsert.slice(i, i + BULK_INSERT_BATCH_SIZE));
    }
  });
  invalidateParticipantsCache(owned.id);

  logger.info(
    {
      event: "participants.bulk_added",
      eventId: owned.id,
      added: valuesToInsert.length,
      batches: Math.ceil(valuesToInsert.length / BULK_INSERT_BATCH_SIZE),
      actorId: auth.uid,
      requestId: auth.meta?.requestId,
    },
    "Bulk participants imported",
  );

  return { success: true, added: valuesToInsert.length, results };
}

export async function updateEventStages(eventId: string, stages: Stage[]) {
  const auth = await authorizeAdmin();
  if (!auth.uid) return { error: auth.error };

  const owned = await verifyOwnedEvent(eventId, auth.uid);
  if (!owned) return { error: "Event not found or unauthorized" };

  const parsed = stagesArraySchema.safeParse(stages);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message || "Invalid stages input" };
  }

  const [updated] = await db
    .update(events)
    .set({ stages: parsed.data })
    .where(and(eq(events.id, owned.id), eq(events.adminUid, auth.uid)))
    .returning({ id: events.id });

  if (!updated) return { error: "Event not found or unauthorized" };
  invalidateEventCache(owned.id);

  logger.info(
    {
      event: "event.stages_updated",
      eventId: owned.id,
      stageCount: parsed.data.length,
      actorId: auth.uid,
      requestId: auth.meta?.requestId,
    },
    "Event stages updated",
  );

  return { success: true };
}
