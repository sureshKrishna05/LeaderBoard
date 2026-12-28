CREATE TABLE "judge_invites" (
	"id" text PRIMARY KEY NOT NULL,
	"event_id" text NOT NULL,
	"judge_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"redeemed_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "judge_sessions" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"event_id" text NOT NULL,
	"judge_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "judges" (
	"id" text PRIMARY KEY NOT NULL,
	"event_id" text NOT NULL,
	"display_name" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"assigned_stage_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"source" text DEFAULT 'invite' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_at" timestamp with time zone,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "score_operations" (
	"actor_key" text NOT NULL,
	"operation_id" text NOT NULL,
	"event_id" text NOT NULL,
	"request_hash" text NOT NULL,
	"response_json" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "score_operations_actor_key_operation_id_pk" PRIMARY KEY("actor_key","operation_id")
);
--> statement-breakpoint
CREATE TABLE "score_outbox" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"event_id" text NOT NULL,
	"visibility_version" integer NOT NULL,
	"payload_type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "score_revisions" (
	"id" text PRIMARY KEY NOT NULL,
	"score_id" text NOT NULL,
	"event_id" text NOT NULL,
	"participant_id" text NOT NULL,
	"judge_id" text,
	"stage_id" text NOT NULL,
	"revision" integer NOT NULL,
	"action" text NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" text NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"prior_value" jsonb,
	"new_value" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "scores_event_idx";--> statement-breakpoint
ALTER TABLE "admin_users" ADD COLUMN "role" text DEFAULT 'admin' NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "qr_token_hash" text;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "qr_token_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "qr_token_revoked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "visibility_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "scoring_paused" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "scores" ADD COLUMN "judge_id" text;--> statement-breakpoint
ALTER TABLE "scores" ADD COLUMN "revision" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "scores" ADD COLUMN "legacy_score_key" text;--> statement-breakpoint
ALTER TABLE "judge_invites" ADD CONSTRAINT "judge_invites_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "judge_invites" ADD CONSTRAINT "judge_invites_judge_id_judges_id_fk" FOREIGN KEY ("judge_id") REFERENCES "public"."judges"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "judge_sessions" ADD CONSTRAINT "judge_sessions_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "judge_sessions" ADD CONSTRAINT "judge_sessions_judge_id_judges_id_fk" FOREIGN KEY ("judge_id") REFERENCES "public"."judges"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "judges" ADD CONSTRAINT "judges_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "score_operations" ADD CONSTRAINT "score_operations_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "score_outbox" ADD CONSTRAINT "score_outbox_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "score_revisions" ADD CONSTRAINT "score_revisions_score_id_scores_id_fk" FOREIGN KEY ("score_id") REFERENCES "public"."scores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "score_revisions" ADD CONSTRAINT "score_revisions_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "score_revisions" ADD CONSTRAINT "score_revisions_participant_id_participants_id_fk" FOREIGN KEY ("participant_id") REFERENCES "public"."participants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "score_revisions" ADD CONSTRAINT "score_revisions_judge_id_judges_id_fk" FOREIGN KEY ("judge_id") REFERENCES "public"."judges"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "judge_invites_token_hash_idx" ON "judge_invites" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "judge_invites_event_judge_idx" ON "judge_invites" USING btree ("event_id","judge_id");--> statement-breakpoint
CREATE INDEX "judge_sessions_event_judge_idx" ON "judge_sessions" USING btree ("event_id","judge_id");--> statement-breakpoint
CREATE INDEX "judge_sessions_expires_at_idx" ON "judge_sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "judges_event_status_idx" ON "judges" USING btree ("event_id","status");--> statement-breakpoint
CREATE INDEX "score_operations_event_created_idx" ON "score_operations" USING btree ("event_id","created_at");--> statement-breakpoint
CREATE INDEX "score_outbox_pending_idx" ON "score_outbox" USING btree ("published_at","id");--> statement-breakpoint
CREATE INDEX "score_outbox_event_id_idx" ON "score_outbox" USING btree ("event_id","id");--> statement-breakpoint
CREATE INDEX "score_revisions_score_rev_idx" ON "score_revisions" USING btree ("score_id","revision");--> statement-breakpoint
CREATE INDEX "score_revisions_event_created_idx" ON "score_revisions" USING btree ("event_id","created_at");--> statement-breakpoint
ALTER TABLE "scores" ADD CONSTRAINT "scores_judge_id_judges_id_fk" FOREIGN KEY ("judge_id") REFERENCES "public"."judges"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "events_qr_token_hash_idx" ON "events" USING btree ("qr_token_hash");--> statement-breakpoint
CREATE INDEX "events_admin_uid_created_idx" ON "events" USING btree ("admin_uid","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "scores_event_judge_stage_participant_idx" ON "scores" USING btree ("event_id","judge_id","stage_id","participant_id");