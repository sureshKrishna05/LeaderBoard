import { z } from "zod";

export const MAX_TEAM_MEMBERS = 4; // Consistent policy shared across UI & server (F-14)
export const MAX_STAGES_PER_EVENT = 20;
export const MAX_CRITERIA_PER_STAGE = 30;
export const MAX_CRITERION_POINTS = 1000;
export const MAX_BULK_IMPORT_ROWS = 500;
export const MAX_SCORE_TOTAL = 1_000_000;

export const entityIdSchema = z
  .string()
  .trim()
  .min(1, "ID is required")
  .max(64, "ID is too long")
  .regex(/^[a-zA-Z0-9_-]+$/, "Invalid ID format");

export const operationIdSchema = z
  .string()
  .trim()
  .min(8, "Operation ID is too short")
  .max(128, "Operation ID is too long")
  .regex(/^[a-zA-Z0-9._:-]+$/, "Invalid operation ID format");

export const leaderboardModeSchema = z.enum(["hidden", "live", "revealed"]);

export function isRealIsoDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export const criterionSchema = z.object({
  id: entityIdSchema,
  name: z.string().trim().min(1, "Criterion name is required").max(120),
  maxPoints: z.number().int().min(1).max(MAX_CRITERION_POINTS),
});

export const stageSchema = z
  .object({
    id: entityIdSchema,
    name: z.string().trim().min(1, "Stage name is required").max(120),
    enabled: z.boolean().default(false),
    criteria: z
      .array(criterionSchema)
      .max(MAX_CRITERIA_PER_STAGE)
      .default([]),
  })
  .superRefine((stage, ctx) => {
    const seen = new Set<string>();
    for (const c of stage.criteria) {
      if (seen.has(c.id)) {
        ctx.addIssue({
          code: "custom",
          message: `Duplicate criterion ID: ${c.id}`,
          path: ["criteria"],
        });
      }
      seen.add(c.id);
    }
  });

export const stagesArraySchema = z
  .array(stageSchema)
  .max(MAX_STAGES_PER_EVENT)
  .superRefine((stages, ctx) => {
    const seen = new Set<string>();
    for (const s of stages) {
      if (seen.has(s.id)) {
        ctx.addIssue({
          code: "custom",
          message: `Duplicate stage ID: ${s.id}`,
        });
      }
      seen.add(s.id);
    }
  });

export type Criterion = z.infer<typeof criterionSchema>;
export type Stage = z.infer<typeof stageSchema>;

export const scoreSchema = z.object({
  eventId: entityIdSchema,
  participantId: entityIdSchema,
  stageId: entityIdSchema,
  criteriaScores: z
    .record(
      z.string().min(1).max(64),
      z.number().int().min(0).max(MAX_CRITERION_POINTS).finite(),
    )
    .refine((obj) => Object.keys(obj).length <= MAX_CRITERIA_PER_STAGE, {
      message: "Too many criteria entries",
    }),
  feedback: z.string().max(500).optional().default(""),
  operationId: operationIdSchema.optional(),
  expectedRevision: z.number().int().min(1).optional(),
  // Optional display-only field (ignored for authorization; identity comes strictly from verified session)
  judgeName: z.string().max(120).optional(),
});

export const noShowSchema = z.object({
  eventId: entityIdSchema,
  participantId: entityIdSchema,
  stageId: entityIdSchema,
  operationId: operationIdSchema.optional(),
  expectedRevision: z.number().int().min(1).optional(),
  judgeName: z.string().max(120).optional(),
});

// Ribbons based on percentage
export const RIBBONS = {
  outstanding: {
    label: "Outstanding",
    emoji: "🏆",
    color: "text-yellow-600",
    bg: "bg-yellow-50",
    border: "border-yellow-200",
  },
  achievement: {
    label: "Achievement",
    emoji: "⭐",
    color: "text-blue-600",
    bg: "bg-blue-50",
    border: "border-blue-200",
  },
  participation: {
    label: "Participation",
    emoji: "🎗️",
    color: "text-emerald-600",
    bg: "bg-emerald-50",
    border: "border-emerald-200",
  },
} as const;

export type RibbonType = keyof typeof RIBBONS;

export function assignRibbon(percentage: number): RibbonType {
  if (percentage >= 80) return "outstanding";
  if (percentage >= 50) return "achievement";
  return "participation";
}

export const eventSchema = z.object({
  name: z.string().trim().min(1, "Event name is required").max(200),
  date: z
    .string()
    .trim()
    .refine(isRealIsoDate, "Date must be a valid YYYY-MM-DD calendar date"),
  stages: stagesArraySchema.optional().default([]),
});

export const participantSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(200),
  projectTitle: z.string().trim().max(1000).optional().default(""),
  type: z.enum(["individual", "team"]).default("individual"),
  members: z
    .array(z.string().trim().min(1).max(200))
    .max(MAX_TEAM_MEMBERS, `A team can have no more than ${MAX_TEAM_MEMBERS} members`)
    .optional()
    .default([]),
  projectCategory: z.string().trim().max(500).optional().default(""),
  registrationNumber: z.string().trim().max(100).optional().default(""),
  description: z.string().trim().max(5000).optional().default(""),
  summary: z.string().trim().max(5000).optional().default(""),
  grade: z.string().trim().max(100).optional().default(""),
  parentEmail: z
    .string()
    .trim()
    .max(320)
    .refine((v) => v === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), {
      message: "Invalid email address",
    })
    .optional()
    .default(""),
  needsOutlet: z.boolean().optional().default(false),
  table: z.number().int().min(0).max(100000).optional(),
  location: z.number().int().min(0).max(100000).optional(),
  trackId: entityIdSchema.nullable().optional(),
  panelId: entityIdSchema.nullable().optional(),
});

export const updateParticipantSchema = participantSchema.extend({
  type: z.enum(["individual", "team"]).optional().default("individual"),
});

export const bulkParticipantsSchema = z
  .array(participantSchema)
  .min(1, "At least one participant is required")
  .max(MAX_BULK_IMPORT_ROWS, `Maximum ${MAX_BULK_IMPORT_ROWS} participants per import batch`);

export const adminCorrectionSchema = z.object({
  eventId: entityIdSchema,
  scoreId: z.string().trim().min(1).max(200),
  criteriaScores: z
    .record(
      z.string().min(1).max(64),
      z.number().int().min(0).max(MAX_CRITERION_POINTS).finite(),
    )
    .optional(),
  feedback: z.string().max(500).optional(),
  noShow: z.boolean().optional(),
  reason: z.string().trim().min(3, "Correction reason is required").max(500),
  expectedRevision: z.number().int().min(1),
  operationId: operationIdSchema,
});

export const MAX_TRACKS_PER_EVENT = 50;
export const MAX_PANELS_PER_TRACK = 100;

export const trackInputSchema = z.object({
  eventId: entityIdSchema,
  name: z.string().trim().min(1, "Track name is required").max(120),
  sortOrder: z.number().int().min(0).max(1000).optional(),
});

export const trackUpdateSchema = z.object({
  eventId: entityIdSchema,
  trackId: entityIdSchema,
  name: z.string().trim().min(1, "Track name is required").max(120),
  sortOrder: z.number().int().min(0).max(1000).optional(),
});

export const panelInputSchema = z.object({
  eventId: entityIdSchema,
  trackId: entityIdSchema,
  name: z.string().trim().min(1, "Panel name is required").max(120),
  maxCapacity: z.number().int().min(1).max(5000).nullable().optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
});

export const panelUpdateSchema = z.object({
  eventId: entityIdSchema,
  panelId: entityIdSchema,
  name: z.string().trim().min(1, "Panel name is required").max(120),
  maxCapacity: z.number().int().min(1).max(5000).nullable().optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
});

export const bulkAssignParticipantsSchema = z.object({
  eventId: entityIdSchema,
  participantIds: z.array(entityIdSchema).min(1).max(MAX_BULK_IMPORT_ROWS),
  trackId: entityIdSchema.nullable(),
  panelId: entityIdSchema.nullable(),
});

export const setJudgePanelsSchema = z.object({
  eventId: entityIdSchema,
  judgeId: entityIdSchema,
  panelIds: z.array(entityIdSchema).max(MAX_PANELS_PER_TRACK),
});

export const bulkSetJudgesPanelsSchema = z.object({
  eventId: entityIdSchema,
  judgeIds: z.array(entityIdSchema).min(1).max(100),
  panelIds: z.array(entityIdSchema).max(MAX_PANELS_PER_TRACK),
});

export const swapJudgePanelsSchema = z.object({
  eventId: entityIdSchema,
  judgeAId: entityIdSchema,
  judgeBId: entityIdSchema,
});

export type ScoreInput = z.infer<typeof scoreSchema>;
export type NoShowInput = z.infer<typeof noShowSchema>;
export type EventInput = z.infer<typeof eventSchema>;
export type ParticipantInput = z.infer<typeof participantSchema>;
