"use server";

import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "@/db";
import {
  events,
  judgePanelAssignments,
  judges,
  panels,
  participants,
  tracks,
} from "@/db/schema";
import { getSessionUid } from "@/lib/actions/auth";
import { logger } from "@/lib/logger";
import {
  invalidatePanelsCache,
  invalidateParticipantsCache,
  invalidateTracksCache,
} from "@/lib/queries";
import {
  checkRateLimit,
  getRequestMeta,
  rateLimitErrorMessage,
} from "@/lib/rate-limit";
import {
  bulkAssignParticipantsSchema,
  bulkSetJudgesPanelsSchema,
  entityIdSchema,
  MAX_PANELS_PER_TRACK,
  MAX_TRACKS_PER_EVENT,
  panelInputSchema,
  panelUpdateSchema,
  setJudgePanelsSchema,
  swapJudgePanelsSchema,
  trackInputSchema,
  trackUpdateSchema,
} from "@/lib/schemas";

async function requireOwnedEvent(eventId: string) {
  const uid = await getSessionUid();
  if (!uid) return { uid: null, meta: null, error: "Not authenticated" as const };

  const meta = await getRequestMeta();
  const rl = await checkRateLimit("admin", meta.ipKey, meta);
  if (!rl.allowed) return { uid: null, meta, error: rateLimitErrorMessage(rl) };

  const idCheck = entityIdSchema.safeParse(eventId);
  if (!idCheck.success) return { uid: null, meta, error: "Invalid event ID" as const };

  const [eventRow] = await db
    .select({ id: events.id, adminUid: events.adminUid })
    .from(events)
    .where(and(eq(events.id, idCheck.data), eq(events.adminUid, uid)))
    .limit(1);

  if (!eventRow) return { uid: null, meta, error: "Event not found or unauthorized" as const };
  return { uid, meta, eventRow, error: null };
}

function getPgCode(err: unknown): string | undefined {
  return (
    (err as { code?: string; cause?: { code?: string } })?.code ||
    (err as { cause?: { code?: string } })?.cause?.code
  );
}

export async function createTrack(input: {
  eventId: string;
  name: string;
  sortOrder?: number;
}) {
  const parsed = trackInputSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message || "Invalid track input" };
  }

  const owned = await requireOwnedEvent(parsed.data.eventId);
  if (!owned.uid || !owned.eventRow) return { error: owned.error };

  const existing = await db
    .select({ id: tracks.id })
    .from(tracks)
    .where(eq(tracks.eventId, owned.eventRow.id));

  if (existing.length >= MAX_TRACKS_PER_EVENT) {
    return { error: `Maximum ${MAX_TRACKS_PER_EVENT} tracks per event.` };
  }

  const id = `trk_${nanoid(10)}`;
  const sortOrder = parsed.data.sortOrder ?? existing.length;

  try {
    const [row] = await db
      .insert(tracks)
      .values({
        id,
        eventId: owned.eventRow.id,
        name: parsed.data.name,
        sortOrder,
      })
      .returning();

    logger.info(
      { event: "track.created", eventId: owned.eventRow.id, trackId: id, actorId: owned.uid },
      "Track created",
    );
    invalidateTracksCache(owned.eventRow.id);

    return {
      success: true,
      track: {
        id: row.id,
        eventId: row.eventId,
        name: row.name,
        sortOrder: row.sortOrder,
        createdAt: row.createdAt.toISOString(),
      },
    };
  } catch (err) {
    if (getPgCode(err) === "23505") {
      return { error: "A track with that name already exists in this event." };
    }
    return { error: "Could not create track." };
  }
}

export async function updateTrack(input: {
  eventId: string;
  trackId: string;
  name: string;
  sortOrder?: number;
}) {
  const parsed = trackUpdateSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message || "Invalid track update" };
  }

  const owned = await requireOwnedEvent(parsed.data.eventId);
  if (!owned.uid || !owned.eventRow) return { error: owned.error };

  try {
    const [updated] = await db
      .update(tracks)
      .set({
        name: parsed.data.name,
        ...(parsed.data.sortOrder !== undefined ? { sortOrder: parsed.data.sortOrder } : {}),
      })
      .where(and(eq(tracks.eventId, owned.eventRow.id), eq(tracks.id, parsed.data.trackId)))
      .returning();

    if (!updated) return { error: "Track not found." };
    invalidateTracksCache(owned.eventRow.id);
    return {
      success: true,
      track: {
        id: updated.id,
        eventId: updated.eventId,
        name: updated.name,
        sortOrder: updated.sortOrder,
        createdAt: updated.createdAt.toISOString(),
      },
    };
  } catch (err) {
    if (getPgCode(err) === "23505") {
      return { error: "A track with that name already exists." };
    }
    return { error: "Could not update track." };
  }
}

export async function deleteTrack(eventId: string, trackId: string) {
  const owned = await requireOwnedEvent(eventId);
  if (!owned.uid || !owned.eventRow) return { error: owned.error };

  const tidCheck = entityIdSchema.safeParse(trackId);
  if (!tidCheck.success) return { error: "Invalid track ID" };

  const [deleted] = await db
    .delete(tracks)
    .where(and(eq(tracks.eventId, owned.eventRow.id), eq(tracks.id, tidCheck.data)))
    .returning({ id: tracks.id });

  if (!deleted) return { error: "Track not found." };
  invalidateTracksCache(owned.eventRow.id);
  invalidatePanelsCache(owned.eventRow.id);
  invalidateParticipantsCache(owned.eventRow.id);

  logger.info(
    { event: "track.deleted", eventId: owned.eventRow.id, trackId: tidCheck.data, actorId: owned.uid },
    "Track deleted",
  );
  return { success: true };
}

export async function createPanel(input: {
  eventId: string;
  trackId: string;
  name: string;
  maxCapacity?: number | null;
  sortOrder?: number;
}) {
  const parsed = panelInputSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message || "Invalid panel input" };
  }

  const owned = await requireOwnedEvent(parsed.data.eventId);
  if (!owned.uid || !owned.eventRow) return { error: owned.error };

  const [track] = await db
    .select({ id: tracks.id })
    .from(tracks)
    .where(and(eq(tracks.eventId, owned.eventRow.id), eq(tracks.id, parsed.data.trackId)))
    .limit(1);

  if (!track) return { error: "Track not found in this event." };

  const existing = await db
    .select({ id: panels.id })
    .from(panels)
    .where(and(eq(panels.eventId, owned.eventRow.id), eq(panels.trackId, track.id)));

  if (existing.length >= MAX_PANELS_PER_TRACK) {
    return { error: `Maximum ${MAX_PANELS_PER_TRACK} panels per track.` };
  }

  const id = `pnl_${nanoid(10)}`;
  const sortOrder = parsed.data.sortOrder ?? existing.length;

  try {
    const [row] = await db
      .insert(panels)
      .values({
        id,
        eventId: owned.eventRow.id,
        trackId: track.id,
        name: parsed.data.name,
        maxCapacity: parsed.data.maxCapacity ?? null,
        sortOrder,
      })
      .returning();

    logger.info(
      {
        event: "panel.created",
        eventId: owned.eventRow.id,
        trackId: track.id,
        panelId: id,
        actorId: owned.uid,
      },
      "Panel created",
    );
    invalidatePanelsCache(owned.eventRow.id);

    return {
      success: true,
      panel: {
        id: row.id,
        eventId: row.eventId,
        trackId: row.trackId,
        name: row.name,
        maxCapacity: row.maxCapacity ?? null,
        sortOrder: row.sortOrder,
        createdAt: row.createdAt.toISOString(),
      },
    };
  } catch (err) {
    if (getPgCode(err) === "23505") {
      return { error: "A panel with that name already exists in this track." };
    }
    return { error: "Could not create panel." };
  }
}

export async function updatePanel(input: {
  eventId: string;
  panelId: string;
  name: string;
  maxCapacity?: number | null;
  sortOrder?: number;
}) {
  const parsed = panelUpdateSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message || "Invalid panel update" };
  }

  const owned = await requireOwnedEvent(parsed.data.eventId);
  if (!owned.uid || !owned.eventRow) return { error: owned.error };

  try {
    const [updated] = await db
      .update(panels)
      .set({
        name: parsed.data.name,
        maxCapacity: parsed.data.maxCapacity ?? null,
        ...(parsed.data.sortOrder !== undefined ? { sortOrder: parsed.data.sortOrder } : {}),
      })
      .where(and(eq(panels.eventId, owned.eventRow.id), eq(panels.id, parsed.data.panelId)))
      .returning();

    if (!updated) return { error: "Panel not found." };
    invalidatePanelsCache(owned.eventRow.id);
    return {
      success: true,
      panel: {
        id: updated.id,
        eventId: updated.eventId,
        trackId: updated.trackId,
        name: updated.name,
        maxCapacity: updated.maxCapacity ?? null,
        sortOrder: updated.sortOrder,
        createdAt: updated.createdAt.toISOString(),
      },
    };
  } catch (err) {
    if (getPgCode(err) === "23505") {
      return { error: "A panel with that name already exists in this track." };
    }
    return { error: "Could not update panel." };
  }
}

export async function deletePanel(eventId: string, panelId: string) {
  const owned = await requireOwnedEvent(eventId);
  if (!owned.uid || !owned.eventRow) return { error: owned.error };

  const pidCheck = entityIdSchema.safeParse(panelId);
  if (!pidCheck.success) return { error: "Invalid panel ID" };

  const [deleted] = await db
    .delete(panels)
    .where(and(eq(panels.eventId, owned.eventRow.id), eq(panels.id, pidCheck.data)))
    .returning({ id: panels.id });

  if (!deleted) return { error: "Panel not found." };
  invalidatePanelsCache(owned.eventRow.id);
  invalidateParticipantsCache(owned.eventRow.id);

  logger.info(
    { event: "panel.deleted", eventId: owned.eventRow.id, panelId: pidCheck.data, actorId: owned.uid },
    "Panel deleted",
  );
  return { success: true };
}

/**
 * Bulk-assign participants to a track + optional panel (or unassign if null).
 */
export async function bulkAssignParticipants(input: {
  eventId: string;
  participantIds: string[];
  trackId: string | null;
  panelId: string | null;
}) {
  const parsed = bulkAssignParticipantsSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message || "Invalid assignment input" };
  }

  const owned = await requireOwnedEvent(parsed.data.eventId);
  if (!owned.uid || !owned.eventRow) return { error: owned.error };

  let resolvedTrackId: string | null = parsed.data.trackId;
  const resolvedPanelId: string | null = parsed.data.panelId;

  if (resolvedPanelId) {
    const [panel] = await db
      .select({ id: panels.id, trackId: panels.trackId })
      .from(panels)
      .where(and(eq(panels.eventId, owned.eventRow.id), eq(panels.id, resolvedPanelId)))
      .limit(1);
    if (!panel) return { error: "Panel not found in this event." };
    if (resolvedTrackId && resolvedTrackId !== panel.trackId) {
      return { error: "Selected panel does not belong to the selected track." };
    }
    resolvedTrackId = panel.trackId;
  } else if (resolvedTrackId) {
    const [track] = await db
      .select({ id: tracks.id })
      .from(tracks)
      .where(and(eq(tracks.eventId, owned.eventRow.id), eq(tracks.id, resolvedTrackId)))
      .limit(1);
    if (!track) return { error: "Track not found in this event." };
  }

  const updated = await db
    .update(participants)
    .set({ trackId: resolvedTrackId, panelId: resolvedPanelId })
    .where(
      and(
        eq(participants.eventId, owned.eventRow.id),
        inArray(participants.id, parsed.data.participantIds),
      ),
    )
    .returning({ id: participants.id });

  invalidateParticipantsCache(owned.eventRow.id);
  return { success: true, updatedCount: updated.length };
}

/**
 * Evenly distribute participants inside a track across its panels (respecting optional maxCapacity).
 * If `includeAlreadyAssigned` is false, only distributes participants in that track without a panel.
 */
export async function autoDistributeTrackParticipants(
  eventId: string,
  trackId: string,
  includeAlreadyAssigned = false,
) {
  const owned = await requireOwnedEvent(eventId);
  if (!owned.uid || !owned.eventRow) return { error: owned.error };

  const tidCheck = entityIdSchema.safeParse(trackId);
  if (!tidCheck.success) return { error: "Invalid track ID" };

  const [trackPanels, trackParticipants] = await Promise.all([
    db
      .select()
      .from(panels)
      .where(and(eq(panels.eventId, owned.eventRow.id), eq(panels.trackId, tidCheck.data)))
      .orderBy(asc(panels.sortOrder), asc(panels.createdAt)),
    db
      .select({ id: participants.id, panelId: participants.panelId })
      .from(participants)
      .where(
        and(
          eq(participants.eventId, owned.eventRow.id),
          eq(participants.trackId, tidCheck.data),
          ...(includeAlreadyAssigned ? [] : [isNull(participants.panelId)]),
        ),
      )
      .orderBy(asc(participants.createdAt)),
  ]);

  if (trackPanels.length === 0) {
    return { error: "Create at least one panel in this track first." };
  }
  if (trackParticipants.length === 0) {
    return { error: "No eligible participants in this track to distribute." };
  }

  // Track current load per panel so distribution balances evenly
  const load = new Map<string, number>();
  for (const p of trackPanels) load.set(p.id, 0);

  if (!includeAlreadyAssigned) {
    const existingAssigned = await db
      .select({ panelId: participants.panelId })
      .from(participants)
      .where(
        and(
          eq(participants.eventId, owned.eventRow.id),
          eq(participants.trackId, tidCheck.data),
        ),
      );
    for (const row of existingAssigned) {
      if (row.panelId && load.has(row.panelId)) {
        load.set(row.panelId, (load.get(row.panelId) || 0) + 1);
      }
    }
  }

  const updatesByPanel = new Map<string, string[]>();
  let skippedCapacity = 0;

  for (const student of trackParticipants) {
    // Pick least-loaded panel that still has room
    let chosen: (typeof trackPanels)[number] | null = null;
    let minLoad = Infinity;

    for (const pnl of trackPanels) {
      const current = load.get(pnl.id) || 0;
      if (pnl.maxCapacity !== null && current >= pnl.maxCapacity) continue;
      if (current < minLoad) {
        minLoad = current;
        chosen = pnl;
      }
    }

    if (!chosen) {
      skippedCapacity++;
      continue;
    }

    load.set(chosen.id, minLoad + 1);
    const list = updatesByPanel.get(chosen.id) || [];
    list.push(student.id);
    updatesByPanel.set(chosen.id, list);
  }

  let assignedCount = 0;
  const assignments: Record<string, string> = {};
  await db.transaction(async (tx) => {
    for (const [panelId, ids] of updatesByPanel.entries()) {
      assignedCount += ids.length;
      for (const pid of ids) assignments[pid] = panelId;
      await tx
        .update(participants)
        .set({ panelId })
        .where(
          and(
            eq(participants.eventId, owned.eventRow!.id),
            inArray(participants.id, ids),
          ),
        );
    }
  });

  invalidateParticipantsCache(owned.eventRow.id);
  return { success: true, assignedCount, skippedCapacity, assignments };
}

/**
 * Admin-only: replace a judge's assigned panels atomically without affecting any submitted scores.
 */
export async function setJudgePanels(input: {
  eventId: string;
  judgeId: string;
  panelIds: string[];
}) {
  const parsed = setJudgePanelsSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message || "Invalid panel assignment" };
  }

  const owned = await requireOwnedEvent(parsed.data.eventId);
  if (!owned.uid || !owned.eventRow) return { error: owned.error };

  const [judge] = await db
    .select({ id: judges.id })
    .from(judges)
    .where(and(eq(judges.eventId, owned.eventRow.id), eq(judges.id, parsed.data.judgeId)))
    .limit(1);

  if (!judge) return { error: "Judge not found in this event." };

  const uniquePanelIds = Array.from(new Set(parsed.data.panelIds));
  let validPanels: { id: string; trackId: string }[] = [];

  if (uniquePanelIds.length > 0) {
    validPanels = await db
      .select({ id: panels.id, trackId: panels.trackId })
      .from(panels)
      .where(
        and(eq(panels.eventId, owned.eventRow.id), inArray(panels.id, uniquePanelIds)),
      );
    if (validPanels.length !== uniquePanelIds.length) {
      return { error: "One or more selected panels do not belong to this event." };
    }
  }

  await db.transaction(async (tx) => {
    await tx
      .delete(judgePanelAssignments)
      .where(
        and(
          eq(judgePanelAssignments.eventId, owned.eventRow!.id),
          eq(judgePanelAssignments.judgeId, judge.id),
        ),
      );

    if (validPanels.length > 0) {
      await tx.insert(judgePanelAssignments).values(
        validPanels.map((p) => ({
          eventId: owned.eventRow!.id,
          judgeId: judge.id,
          trackId: p.trackId,
          panelId: p.id,
        })),
      );
    }
  });

  logger.info(
    {
      event: "judge.panels_updated",
      eventId: owned.eventRow.id,
      judgeId: judge.id,
      panelCount: validPanels.length,
      actorId: owned.uid,
    },
    "Judge panel assignments updated",
  );

  return { success: true, panelIds: uniquePanelIds };
}

/**
 * Admin-only: bulk assign multiple judges to the same set of panels.
 */
export async function bulkSetJudgesPanels(input: {
  eventId: string;
  judgeIds: string[];
  panelIds: string[];
}) {
  const parsed = bulkSetJudgesPanelsSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message || "Invalid bulk assignment" };
  }

  const owned = await requireOwnedEvent(parsed.data.eventId);
  if (!owned.uid || !owned.eventRow) return { error: owned.error };

  const uniqueJudgeIds = Array.from(new Set(parsed.data.judgeIds));
  const uniquePanelIds = Array.from(new Set(parsed.data.panelIds));

  const validJudges = await db
    .select({ id: judges.id })
    .from(judges)
    .where(
      and(eq(judges.eventId, owned.eventRow.id), inArray(judges.id, uniqueJudgeIds)),
    );
  if (validJudges.length === 0) return { error: "No matching judges found." };

  let validPanels: { id: string; trackId: string }[] = [];
  if (uniquePanelIds.length > 0) {
    validPanels = await db
      .select({ id: panels.id, trackId: panels.trackId })
      .from(panels)
      .where(
        and(eq(panels.eventId, owned.eventRow.id), inArray(panels.id, uniquePanelIds)),
      );
    if (validPanels.length !== uniquePanelIds.length) {
      return { error: "One or more selected panels do not belong to this event." };
    }
  }

  await db.transaction(async (tx) => {
    await tx
      .delete(judgePanelAssignments)
      .where(
        and(
          eq(judgePanelAssignments.eventId, owned.eventRow!.id),
          inArray(judgePanelAssignments.judgeId, validJudges.map((j) => j.id)),
        ),
      );

    if (validPanels.length > 0) {
      const rows = validJudges.flatMap((j) =>
        validPanels.map((p) => ({
          eventId: owned.eventRow!.id,
          judgeId: j.id,
          trackId: p.trackId,
          panelId: p.id,
        })),
      );
      await tx.insert(judgePanelAssignments).values(rows);
    }
  });

  logger.info(
    {
      event: "judge.bulk_panels_updated",
      eventId: owned.eventRow.id,
      judgeCount: validJudges.length,
      panelCount: validPanels.length,
      actorId: owned.uid,
    },
    "Bulk judge panel assignments updated",
  );

  return { success: true, updatedJudges: validJudges.length };
}

/**
 * Admin-only: atomically swap all panel assignments between two judges (scores preserved).
 */
export async function swapJudgePanels(input: {
  eventId: string;
  judgeAId: string;
  judgeBId: string;
}) {
  const parsed = swapJudgePanelsSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message || "Invalid swap input" };
  }
  if (parsed.data.judgeAId === parsed.data.judgeBId) {
    return { error: "Choose two different judges to swap." };
  }

  const owned = await requireOwnedEvent(parsed.data.eventId);
  if (!owned.uid || !owned.eventRow) return { error: owned.error };

  const bothJudges = await db
    .select({ id: judges.id })
    .from(judges)
    .where(
      and(
        eq(judges.eventId, owned.eventRow.id),
        inArray(judges.id, [parsed.data.judgeAId, parsed.data.judgeBId]),
      ),
    );
  if (bothJudges.length !== 2) {
    return { error: "Both judges must belong to this event." };
  }

  await db.transaction(async (tx) => {
    const existing = await tx
      .select({
        judgeId: judgePanelAssignments.judgeId,
        trackId: judgePanelAssignments.trackId,
        panelId: judgePanelAssignments.panelId,
      })
      .from(judgePanelAssignments)
      .where(
        and(
          eq(judgePanelAssignments.eventId, owned.eventRow!.id),
          inArray(judgePanelAssignments.judgeId, [parsed.data.judgeAId, parsed.data.judgeBId]),
        ),
      );

    const panelsOfA = existing.filter((r) => r.judgeId === parsed.data.judgeAId);
    const panelsOfB = existing.filter((r) => r.judgeId === parsed.data.judgeBId);

    await tx
      .delete(judgePanelAssignments)
      .where(
        and(
          eq(judgePanelAssignments.eventId, owned.eventRow!.id),
          inArray(judgePanelAssignments.judgeId, [parsed.data.judgeAId, parsed.data.judgeBId]),
        ),
      );

    const nextRows = [
      ...panelsOfB.map((p) => ({
        eventId: owned.eventRow!.id,
        judgeId: parsed.data.judgeAId,
        trackId: p.trackId,
        panelId: p.panelId,
      })),
      ...panelsOfA.map((p) => ({
        eventId: owned.eventRow!.id,
        judgeId: parsed.data.judgeBId,
        trackId: p.trackId,
        panelId: p.panelId,
      })),
    ];

    if (nextRows.length > 0) {
      await tx.insert(judgePanelAssignments).values(nextRows);
    }
  });

  logger.info(
    {
      event: "judge.panels_swapped",
      eventId: owned.eventRow.id,
      judgeAId: parsed.data.judgeAId,
      judgeBId: parsed.data.judgeBId,
      actorId: owned.uid,
    },
    "Judge panels swapped",
  );

  return { success: true };
}
