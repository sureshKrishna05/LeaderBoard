import { asc, desc, eq, and, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  events,
  judgePanelAssignments,
  panels,
  participants,
  scores,
  tracks,
  type EventRow,
  type PanelRow,
  type ParticipantRow,
  type ScoreRow,
  type TrackRow,
} from "@/db/schema";
import { hashToken } from "@/lib/tokens";
import { publishCacheInvalidation, type CacheScope } from "@/lib/redis";
import type { Stage } from "@/lib/schemas";

export interface PublicParticipant {
  id: string;
  name: string;
  projectTitle: string;
  type: string;
  members: string[];
  projectCategory: string;
  registrationNumber: string;
  description: string;
  summary: string;
  grade: string;
  table: number | undefined;
  location: number | undefined;
  trackId: string | null;
  panelId: string | null;
  createdAt: string;
}

export interface MappedTrack {
  id: string;
  eventId: string;
  name: string;
  sortOrder: number;
  createdAt: string;
}

export interface MappedPanel {
  id: string;
  eventId: string;
  trackId: string;
  name: string;
  maxCapacity: number | null;
  sortOrder: number;
  createdAt: string;
}

export interface MappedJudgePanelAssignment {
  judgeId: string;
  trackId: string;
  panelId: string;
}

export interface AdminParticipant extends PublicParticipant {
  parentEmail: string;
  needsOutlet: boolean;
}

export interface MappedScore {
  id: string;
  participantId: string;
  judgeId: string | null;
  judgeName: string;
  stageId: string;
  criteriaScores: Record<string, number>;
  feedback: string;
  total: number;
  noShow: boolean;
  revision: number;
  submittedAt: string;
}

export interface MappedEvent {
  id: string;
  name: string;
  date: string;
  status: string;
  adminUid: string;
  leaderboardMode: string;
  visibilityVersion: number;
  scoringPaused: boolean;
  stages: Stage[];
  createdAt: string;
}

export function mapPublicParticipant(row: ParticipantRow): PublicParticipant {
  return {
    id: row.id,
    name: row.name,
    projectTitle: row.projectTitle,
    type: row.type,
    members: row.members ?? [],
    projectCategory: row.projectCategory,
    registrationNumber: row.registrationNumber,
    description: row.description,
    summary: row.summary,
    grade: row.grade,
    table: row.tableNumber ?? undefined,
    location: row.locationNumber ?? undefined,
    trackId: row.trackId ?? null,
    panelId: row.panelId ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function mapAdminParticipant(row: ParticipantRow): AdminParticipant {
  return {
    ...mapPublicParticipant(row),
    parentEmail: row.parentEmail,
    needsOutlet: row.needsOutlet,
  };
}

export function mapScore(row: ScoreRow, includeFeedback = true): MappedScore {
  return {
    id: row.id,
    participantId: row.participantId,
    judgeId: row.judgeId ?? null,
    judgeName: row.judgeName,
    stageId: row.stageId,
    criteriaScores: row.criteriaScores ?? {},
    feedback: includeFeedback ? row.feedback : "",
    total: row.total,
    noShow: row.noShow,
    revision: row.revision,
    submittedAt: row.submittedAt.toISOString(),
  };
}

export function mapEvent(row: EventRow): MappedEvent {
  return {
    id: row.id,
    name: row.name,
    date: row.date,
    status: row.status,
    adminUid: row.adminUid,
    leaderboardMode: row.leaderboardMode,
    visibilityVersion: row.visibilityVersion,
    scoringPaused: row.scoringPaused,
    stages: row.stages ?? [],
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listEventsForAdmin(adminUid: string) {
  return db
    .select({
      id: events.id,
      name: events.name,
      date: events.date,
      status: events.status,
      leaderboardMode: events.leaderboardMode,
      scoringPaused: events.scoringPaused,
      createdAt: events.createdAt,
      participantCount: sql<number>`cast((select count(*) from participants p where p.event_id = ${events.id}) as int)`,
      scoreCount: sql<number>`cast((select count(*) from scores s where s.event_id = ${events.id}) as int)`,
    })
    .from(events)
    .where(eq(events.adminUid, adminUid))
    .orderBy(desc(events.createdAt));
}

// Short-TTL coalesced read caches for high-concurrency public/SSR endpoints
const EVENT_CACHE_TTL_MS = 1000;
const PARTICIPANTS_CACHE_TTL_MS = 2000;
const SNAPSHOT_TTL_MS = 1500;

const eventCache = new Map<
  string,
  { expiresAt: number; promise: Promise<MappedEvent | null> }
>();
const participantsCache = new Map<
  string,
  { expiresAt: number; promise: Promise<PublicParticipant[]> }
>();
const snapshotCache = new Map<
  string,
  { expiresAt: number; promise: Promise<MappedScore[]> }
>();

export function applyLocalCacheInvalidation(eventId: string, scopes: CacheScope[]) {
  for (const scope of scopes) {
    if (scope === "event") eventCache.delete(eventId);
    else if (scope === "participants") participantsCache.delete(eventId);
    else if (scope === "tracks") tracksCache.delete(eventId);
    else if (scope === "panels") panelsCache.delete(eventId);
    else if (scope === "snapshot") {
      for (const key of snapshotCache.keys()) {
        if (key.startsWith(`${eventId}:`)) snapshotCache.delete(key);
      }
    }
  }
}

export function invalidateEventCache(eventId: string) {
  eventCache.delete(eventId);
  void publishCacheInvalidation(eventId, ["event"]);
}

export function invalidateParticipantsCache(eventId: string) {
  participantsCache.delete(eventId);
  void publishCacheInvalidation(eventId, ["participants"]);
}

export async function getEventById(id: string): Promise<MappedEvent | null> {
  const now = Date.now();
  const cached = eventCache.get(id);
  if (cached && cached.expiresAt > now) {
    return cached.promise;
  }

  if (eventCache.size > 200) {
    eventCache.clear();
  }

  const promise = db
    .select()
    .from(events)
    .where(eq(events.id, id))
    .limit(1)
    .then(([row]) => (row ? mapEvent(row) : null))
    .catch((err) => {
      eventCache.delete(id);
      throw err;
    });

  eventCache.set(id, { expiresAt: now + EVENT_CACHE_TTL_MS, promise });
  return promise;
}

export async function getOwnedEventById(
  id: string,
  adminUid: string,
): Promise<MappedEvent | null> {
  const [row] = await db
    .select()
    .from(events)
    .where(and(eq(events.id, id), eq(events.adminUid, adminUid)))
    .limit(1);
  return row ? mapEvent(row) : null;
}

export async function getEventBySharedQrToken(
  rawToken: string,
): Promise<MappedEvent | null> {
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const [row] = await db
    .select()
    .from(events)
    .where(eq(events.qrTokenHash, tokenHash))
    .limit(1);

  if (!row) return null;
  if (row.qrTokenRevokedAt) return null;
  if (row.qrTokenExpiresAt && row.qrTokenExpiresAt <= now) return null;
  return mapEvent(row);
}

export async function listParticipantsPublic(
  eventId: string,
): Promise<PublicParticipant[]> {
  const now = Date.now();
  const cached = participantsCache.get(eventId);
  if (cached && cached.expiresAt > now) {
    return cached.promise;
  }

  if (participantsCache.size > 200) {
    participantsCache.clear();
  }

  const promise = db
    .select()
    .from(participants)
    .where(eq(participants.eventId, eventId))
    .orderBy(asc(participants.createdAt))
    .then((rows) => rows.map(mapPublicParticipant))
    .catch((err) => {
      participantsCache.delete(eventId);
      throw err;
    });

  participantsCache.set(eventId, {
    expiresAt: now + PARTICIPANTS_CACHE_TTL_MS,
    promise,
  });
  return promise;
}

export async function listParticipantsForAdmin(
  eventId: string,
  adminUid: string,
): Promise<AdminParticipant[]> {
  const owned = await getOwnedEventById(eventId, adminUid);
  if (!owned) return [];
  const rows = await db
    .select()
    .from(participants)
    .where(eq(participants.eventId, eventId))
    .orderBy(asc(participants.createdAt));
  return rows.map(mapAdminParticipant);
}

export async function getParticipantPublic(
  eventId: string,
  participantId: string,
): Promise<PublicParticipant | null> {
  const [row] = await db
    .select()
    .from(participants)
    .where(
      and(eq(participants.eventId, eventId), eq(participants.id, participantId)),
    )
    .limit(1);
  return row ? mapPublicParticipant(row) : null;
}

export async function listScoresByEvent(
  eventId: string,
  includeFeedback = false,
): Promise<MappedScore[]> {
  const rows = await db
    .select()
    .from(scores)
    .where(eq(scores.eventId, eventId));
  return rows.map((r) => mapScore(r, includeFeedback));
}

export async function listScoresByJudge(
  eventId: string,
  judgeId: string,
): Promise<MappedScore[]> {
  const rows = await db
    .select()
    .from(scores)
    .where(and(eq(scores.eventId, eventId), eq(scores.judgeId, judgeId)));
  return rows.map((r) => mapScore(r, true));
}

export async function getJudgeScoreForParticipantStage(
  eventId: string,
  judgeId: string,
  stageId: string,
  participantId: string,
): Promise<MappedScore | null> {
  const [row] = await db
    .select()
    .from(scores)
    .where(
      and(
        eq(scores.eventId, eventId),
        eq(scores.judgeId, judgeId),
        eq(scores.stageId, stageId),
        eq(scores.participantId, participantId),
      ),
    )
    .limit(1);
  return row ? mapScore(row, true) : null;
}

export async function listScoresByParticipant(
  eventId: string,
  participantId: string,
  includeFeedback = false,
): Promise<MappedScore[]> {
  const rows = await db
    .select()
    .from(scores)
    .where(
      and(eq(scores.eventId, eventId), eq(scores.participantId, participantId)),
    );
  return rows.map((r) => mapScore(r, includeFeedback));
}

// Short-TTL coalesced snapshot cache keyed by eventId + visibilityVersion (performance requirement)
export function invalidatePublicSnapshot(eventId: string) {
  for (const key of snapshotCache.keys()) {
    if (key.startsWith(`${eventId}:`)) snapshotCache.delete(key);
  }
  void publishCacheInvalidation(eventId, ["snapshot"]);
}

export function mapTrack(row: TrackRow): MappedTrack {
  return {
    id: row.id,
    eventId: row.eventId,
    name: row.name,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt.toISOString(),
  };
}

export function mapPanel(row: PanelRow): MappedPanel {
  return {
    id: row.id,
    eventId: row.eventId,
    trackId: row.trackId,
    name: row.name,
    maxCapacity: row.maxCapacity ?? null,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt.toISOString(),
  };
}

const tracksCache = new Map<
  string,
  { expiresAt: number; promise: Promise<MappedTrack[]> }
>();
const panelsCache = new Map<
  string,
  { expiresAt: number; promise: Promise<MappedPanel[]> }
>();

export function invalidateTracksCache(eventId: string) {
  tracksCache.delete(eventId);
  void publishCacheInvalidation(eventId, ["tracks"]);
}

export function invalidatePanelsCache(eventId: string) {
  panelsCache.delete(eventId);
  void publishCacheInvalidation(eventId, ["panels"]);
}

export async function listTracksByEvent(eventId: string): Promise<MappedTrack[]> {
  const now = Date.now();
  const cached = tracksCache.get(eventId);
  if (cached && cached.expiresAt > now) {
    return cached.promise;
  }
  if (tracksCache.size > 200) tracksCache.clear();

  const promise = db
    .select()
    .from(tracks)
    .where(eq(tracks.eventId, eventId))
    .orderBy(asc(tracks.sortOrder), asc(tracks.createdAt))
    .then((rows) => rows.map(mapTrack))
    .catch((err) => {
      tracksCache.delete(eventId);
      throw err;
    });

  tracksCache.set(eventId, { expiresAt: now + PARTICIPANTS_CACHE_TTL_MS, promise });
  return promise;
}

export async function listPanelsByEvent(eventId: string): Promise<MappedPanel[]> {
  const now = Date.now();
  const cached = panelsCache.get(eventId);
  if (cached && cached.expiresAt > now) {
    return cached.promise;
  }
  if (panelsCache.size > 200) panelsCache.clear();

  const promise = db
    .select()
    .from(panels)
    .where(eq(panels.eventId, eventId))
    .orderBy(asc(panels.sortOrder), asc(panels.createdAt))
    .then((rows) => rows.map(mapPanel))
    .catch((err) => {
      panelsCache.delete(eventId);
      throw err;
    });

  panelsCache.set(eventId, { expiresAt: now + PARTICIPANTS_CACHE_TTL_MS, promise });
  return promise;
}

export async function listJudgePanelAssignments(
  eventId: string,
): Promise<MappedJudgePanelAssignment[]> {
  return db
    .select({
      judgeId: judgePanelAssignments.judgeId,
      trackId: judgePanelAssignments.trackId,
      panelId: judgePanelAssignments.panelId,
    })
    .from(judgePanelAssignments)
    .where(eq(judgePanelAssignments.eventId, eventId));
}

export async function getJudgeAssignedPanels(
  eventId: string,
  judgeId: string,
): Promise<{ trackId: string; trackName: string; panelId: string; panelName: string }[]> {
  return db
    .select({
      trackId: tracks.id,
      trackName: tracks.name,
      panelId: panels.id,
      panelName: panels.name,
    })
    .from(judgePanelAssignments)
    .innerJoin(tracks, eq(tracks.id, judgePanelAssignments.trackId))
    .innerJoin(panels, eq(panels.id, judgePanelAssignments.panelId))
    .where(
      and(
        eq(judgePanelAssignments.eventId, eventId),
        eq(judgePanelAssignments.judgeId, judgeId),
      ),
    )
    .orderBy(asc(tracks.sortOrder), asc(panels.sortOrder));
}

/**
 * Compact SQL aggregates for the live admin board (scales cleanly with hundreds of students).
 */
export async function getEventPanelProgress(eventId: string): Promise<{
  participantCountsByPanel: Record<string, number>;
  participantCountsByTrack: Record<string, number>;
  unassignedParticipantCount: number;
  totalParticipantCount: number;
  judgeScoredByPanel: Record<string, Record<string, number>>;
  judgeTotalScored: Record<string, number>;
}> {
  const [panelParticipantRows, trackParticipantRows, scoredByPanelRows, totalScoredRows] =
    await Promise.all([
      db
        .select({
          panelId: participants.panelId,
          count: sql<number>`cast(count(*) as int)`,
        })
        .from(participants)
        .where(eq(participants.eventId, eventId))
        .groupBy(participants.panelId),
      db
        .select({
          trackId: participants.trackId,
          count: sql<number>`cast(count(*) as int)`,
        })
        .from(participants)
        .where(eq(participants.eventId, eventId))
        .groupBy(participants.trackId),
      db
        .select({
          panelId: participants.panelId,
          judgeId: scores.judgeId,
          count: sql<number>`cast(count(distinct ${scores.participantId}) as int)`,
        })
        .from(scores)
        .innerJoin(participants, eq(participants.id, scores.participantId))
        .where(eq(scores.eventId, eventId))
        .groupBy(participants.panelId, scores.judgeId),
      db
        .select({
          judgeId: scores.judgeId,
          count: sql<number>`cast(count(distinct ${scores.participantId}) as int)`,
        })
        .from(scores)
        .where(eq(scores.eventId, eventId))
        .groupBy(scores.judgeId),
    ]);

  const participantCountsByPanel: Record<string, number> = {};
  let unassignedParticipantCount = 0;
  let totalParticipantCount = 0;
  for (const r of panelParticipantRows) {
    totalParticipantCount += r.count;
    if (r.panelId) participantCountsByPanel[r.panelId] = r.count;
    else unassignedParticipantCount += r.count;
  }

  const participantCountsByTrack: Record<string, number> = {};
  for (const r of trackParticipantRows) {
    if (r.trackId) participantCountsByTrack[r.trackId] = r.count;
  }

  const judgeScoredByPanel: Record<string, Record<string, number>> = {};
  for (const r of scoredByPanelRows) {
    if (!r.panelId || !r.judgeId) continue;
    if (!judgeScoredByPanel[r.panelId]) judgeScoredByPanel[r.panelId] = {};
    judgeScoredByPanel[r.panelId][r.judgeId] = r.count;
  }

  const judgeTotalScored: Record<string, number> = {};
  for (const r of totalScoredRows) {
    if (r.judgeId) judgeTotalScored[r.judgeId] = r.count;
  }

  return {
    participantCountsByPanel,
    participantCountsByTrack,
    unassignedParticipantCount,
    totalParticipantCount,
    judgeScoredByPanel,
    judgeTotalScored,
  };
}

export async function getCoalescedPublicScoresSnapshot(
  eventId: string,
  visibilityVersion: number,
): Promise<MappedScore[]> {
  const key = `${eventId}:${visibilityVersion}`;
  const now = Date.now();
  const cached = snapshotCache.get(key);
  if (cached && cached.expiresAt > now) {
    return cached.promise;
  }

  // Bound map growth
  if (snapshotCache.size > 200) {
    snapshotCache.clear();
  }

  const promise = listScoresByEvent(eventId, false).catch((err) => {
    snapshotCache.delete(key);
    throw err;
  });

  snapshotCache.set(key, { expiresAt: now + SNAPSHOT_TTL_MS, promise });
  return promise;
}
