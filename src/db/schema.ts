import {
  pgTable,
  text,
  boolean,
  integer,
  bigserial,
  timestamp,
  jsonb,
  index,
  uniqueIndex,
  primaryKey,
} from "drizzle-orm/pg-core";
import type { Stage } from "@/lib/schemas";

export interface ScoreSnapshotValue {
  criteriaScores: Record<string, number>;
  feedback: string;
  total: number;
  noShow: boolean;
}

export const adminUsers = pgTable(
  "admin_users",
  {
    id: text("id").primaryKey(),
    username: text("username").notNull(),
    passwordHash: text("password_hash").notNull(),
    role: text("role").notNull().default("admin"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("admin_users_username_idx").on(t.username)],
);

export const sessions = pgTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => adminUsers.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("sessions_user_id_idx").on(t.userId),
    index("sessions_expires_at_idx").on(t.expiresAt),
  ],
);

export const events = pgTable(
  "events",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    date: text("date").notNull(),
    status: text("status").notNull().default("active"),
    // Legacy column kept for compatibility during cutover; new tokens store SHA-256 in qrTokenHash.
    qrToken: text("qr_token").notNull(),
    qrTokenHash: text("qr_token_hash"),
    qrTokenExpiresAt: timestamp("qr_token_expires_at", { withTimezone: true }),
    qrTokenRevokedAt: timestamp("qr_token_revoked_at", { withTimezone: true }),
    adminUid: text("admin_uid").notNull().default("admin"),
    leaderboardMode: text("leaderboard_mode").notNull().default("live"),
    visibilityVersion: integer("visibility_version").notNull().default(1),
    scoringPaused: boolean("scoring_paused").notNull().default(false),
    stages: jsonb("stages").$type<Stage[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("events_qr_token_idx").on(t.qrToken),
    uniqueIndex("events_qr_token_hash_idx").on(t.qrTokenHash),
    index("events_admin_uid_created_idx").on(t.adminUid, t.createdAt),
    index("events_created_at_idx").on(t.createdAt),
  ],
);

export const tracks = pgTable(
  "tracks",
  {
    id: text("id").primaryKey(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("tracks_event_sort_idx").on(t.eventId, t.sortOrder, t.createdAt),
    uniqueIndex("tracks_event_name_idx").on(t.eventId, t.name),
  ],
);

export const panels = pgTable(
  "panels",
  {
    id: text("id").primaryKey(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    trackId: text("track_id")
      .notNull()
      .references(() => tracks.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    maxCapacity: integer("max_capacity"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("panels_event_track_sort_idx").on(t.eventId, t.trackId, t.sortOrder),
    uniqueIndex("panels_track_name_idx").on(t.trackId, t.name),
  ],
);

export const participants = pgTable(
  "participants",
  {
    id: text("id").primaryKey(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    trackId: text("track_id").references(() => tracks.id, {
      onDelete: "set null",
    }),
    panelId: text("panel_id").references(() => panels.id, {
      onDelete: "set null",
    }),
    name: text("name").notNull(),
    projectTitle: text("project_title").notNull().default(""),
    type: text("type").notNull().default("individual"),
    members: jsonb("members").$type<string[]>().notNull().default([]),
    projectCategory: text("project_category").notNull().default(""),
    registrationNumber: text("registration_number").notNull().default(""),
    description: text("description").notNull().default(""),
    summary: text("summary").notNull().default(""),
    grade: text("grade").notNull().default(""),
    parentEmail: text("parent_email").notNull().default(""),
    needsOutlet: boolean("needs_outlet").notNull().default(false),
    tableNumber: integer("table_number"),
    locationNumber: integer("location_number"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("participants_event_created_idx").on(t.eventId, t.createdAt),
    index("participants_event_track_panel_idx").on(t.eventId, t.trackId, t.panelId),
  ],
);

export const judges = pgTable(
  "judges",
  {
    id: text("id").primaryKey(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    displayName: text("display_name").notNull(),
    username: text("username"),
    passwordHash: text("password_hash"),
    status: text("status").notNull().default("pending"), // pending | approved | revoked
    assignedStageIds: jsonb("assigned_stage_ids")
      .$type<string[]>()
      .notNull()
      .default([]),
    source: text("source").notNull().default("invite"), // invite | shared_qr | account | migration
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    index("judges_event_status_idx").on(t.eventId, t.status),
    uniqueIndex("judges_event_username_idx").on(t.eventId, t.username),
  ],
);

export const judgePanelAssignments = pgTable(
  "judge_panel_assignments",
  {
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    judgeId: text("judge_id")
      .notNull()
      .references(() => judges.id, { onDelete: "cascade" }),
    trackId: text("track_id")
      .notNull()
      .references(() => tracks.id, { onDelete: "cascade" }),
    panelId: text("panel_id")
      .notNull()
      .references(() => panels.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.judgeId, t.panelId] }),
    index("judge_panel_assignments_event_idx").on(t.eventId),
    index("judge_panel_assignments_panel_idx").on(t.panelId),
  ],
);

export const judgeInvites = pgTable(
  "judge_invites",
  {
    id: text("id").primaryKey(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    judgeId: text("judge_id")
      .notNull()
      .references(() => judges.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    redeemedAt: timestamp("redeemed_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("judge_invites_token_hash_idx").on(t.tokenHash),
    index("judge_invites_event_judge_idx").on(t.eventId, t.judgeId),
  ],
);

export const judgeSessions = pgTable(
  "judge_sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    judgeId: text("judge_id")
      .notNull()
      .references(() => judges.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("judge_sessions_event_judge_idx").on(t.eventId, t.judgeId),
    index("judge_sessions_expires_at_idx").on(t.expiresAt),
  ],
);

export const scores = pgTable(
  "scores",
  {
    id: text("id").primaryKey(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    participantId: text("participant_id")
      .notNull()
      .references(() => participants.id, { onDelete: "cascade" }),
    judgeId: text("judge_id").references(() => judges.id, {
      onDelete: "restrict",
    }),
    judgeName: text("judge_name").notNull(),
    stageId: text("stage_id").notNull(),
    criteriaScores: jsonb("criteria_scores")
      .$type<Record<string, number>>()
      .notNull()
      .default({}),
    feedback: text("feedback").notNull().default(""),
    total: integer("total").notNull().default(0),
    noShow: boolean("no_show").notNull().default(false),
    revision: integer("revision").notNull().default(1),
    legacyScoreKey: text("legacy_score_key"),
    submittedAt: timestamp("submitted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("scores_event_judge_stage_participant_idx").on(
      t.eventId,
      t.judgeId,
      t.stageId,
      t.participantId,
    ),
    index("scores_event_participant_idx").on(t.eventId, t.participantId),
  ],
);

export const scoreRevisions = pgTable(
  "score_revisions",
  {
    id: text("id").primaryKey(),
    scoreId: text("score_id")
      .notNull()
      .references(() => scores.id, { onDelete: "cascade" }),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    participantId: text("participant_id")
      .notNull()
      .references(() => participants.id, { onDelete: "cascade" }),
    judgeId: text("judge_id").references(() => judges.id, {
      onDelete: "set null",
    }),
    stageId: text("stage_id").notNull(),
    revision: integer("revision").notNull(),
    action: text("action").notNull(), // create | update | noshow | admin_correction
    actorType: text("actor_type").notNull(), // judge | admin
    actorId: text("actor_id").notNull(),
    reason: text("reason").notNull().default(""),
    priorValue: jsonb("prior_value").$type<ScoreSnapshotValue | null>(),
    newValue: jsonb("new_value").$type<ScoreSnapshotValue>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("score_revisions_score_rev_idx").on(t.scoreId, t.revision),
    index("score_revisions_event_created_idx").on(t.eventId, t.createdAt),
  ],
);

export const scoreOperations = pgTable(
  "score_operations",
  {
    actorKey: text("actor_key").notNull(),
    operationId: text("operation_id").notNull(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    requestHash: text("request_hash").notNull(),
    responseJson: jsonb("response_json").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.actorKey, t.operationId] }),
    index("score_operations_event_created_idx").on(t.eventId, t.createdAt),
  ],
);

export const scoreOutbox = pgTable(
  "score_outbox",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    visibilityVersion: integer("visibility_version").notNull(),
    payloadType: text("payload_type").notNull(), // score_upsert | visibility_change
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    attempts: integer("attempts").notNull().default(0),
  },
  (t) => [
    index("score_outbox_pending_idx").on(t.publishedAt, t.id),
    index("score_outbox_event_id_idx").on(t.eventId, t.id),
  ],
);

export type AdminUserRow = typeof adminUsers.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type EventRow = typeof events.$inferSelect;
export type TrackRow = typeof tracks.$inferSelect;
export type PanelRow = typeof panels.$inferSelect;
export type ParticipantRow = typeof participants.$inferSelect;
export type JudgeRow = typeof judges.$inferSelect;
export type JudgePanelAssignmentRow = typeof judgePanelAssignments.$inferSelect;
export type JudgeInviteRow = typeof judgeInvites.$inferSelect;
export type JudgeSessionRow = typeof judgeSessions.$inferSelect;
export type ScoreRow = typeof scores.$inferSelect;
export type ScoreRevisionRow = typeof scoreRevisions.$inferSelect;
export type ScoreOperationRow = typeof scoreOperations.$inferSelect;
export type ScoreOutboxRow = typeof scoreOutbox.$inferSelect;
