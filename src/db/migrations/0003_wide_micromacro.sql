CREATE TABLE "judge_panel_assignments" (
	"event_id" text NOT NULL,
	"judge_id" text NOT NULL,
	"track_id" text NOT NULL,
	"panel_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "judge_panel_assignments_judge_id_panel_id_pk" PRIMARY KEY("judge_id","panel_id")
);
--> statement-breakpoint
CREATE TABLE "panels" (
	"id" text PRIMARY KEY NOT NULL,
	"event_id" text NOT NULL,
	"track_id" text NOT NULL,
	"name" text NOT NULL,
	"max_capacity" integer,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tracks" (
	"id" text PRIMARY KEY NOT NULL,
	"event_id" text NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "participants" ADD COLUMN "track_id" text;--> statement-breakpoint
ALTER TABLE "participants" ADD COLUMN "panel_id" text;--> statement-breakpoint
ALTER TABLE "judge_panel_assignments" ADD CONSTRAINT "judge_panel_assignments_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "judge_panel_assignments" ADD CONSTRAINT "judge_panel_assignments_judge_id_judges_id_fk" FOREIGN KEY ("judge_id") REFERENCES "public"."judges"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "judge_panel_assignments" ADD CONSTRAINT "judge_panel_assignments_track_id_tracks_id_fk" FOREIGN KEY ("track_id") REFERENCES "public"."tracks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "judge_panel_assignments" ADD CONSTRAINT "judge_panel_assignments_panel_id_panels_id_fk" FOREIGN KEY ("panel_id") REFERENCES "public"."panels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "panels" ADD CONSTRAINT "panels_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "panels" ADD CONSTRAINT "panels_track_id_tracks_id_fk" FOREIGN KEY ("track_id") REFERENCES "public"."tracks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tracks" ADD CONSTRAINT "tracks_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "judge_panel_assignments_event_idx" ON "judge_panel_assignments" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "judge_panel_assignments_panel_idx" ON "judge_panel_assignments" USING btree ("panel_id");--> statement-breakpoint
CREATE INDEX "panels_event_track_sort_idx" ON "panels" USING btree ("event_id","track_id","sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "panels_track_name_idx" ON "panels" USING btree ("track_id","name");--> statement-breakpoint
CREATE INDEX "tracks_event_sort_idx" ON "tracks" USING btree ("event_id","sort_order","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "tracks_event_name_idx" ON "tracks" USING btree ("event_id","name");--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_track_id_tracks_id_fk" FOREIGN KEY ("track_id") REFERENCES "public"."tracks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_panel_id_panels_id_fk" FOREIGN KEY ("panel_id") REFERENCES "public"."panels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "participants_event_track_panel_idx" ON "participants" USING btree ("event_id","track_id","panel_id");