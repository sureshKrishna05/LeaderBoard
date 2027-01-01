ALTER TABLE "judges" ADD COLUMN "username" text;--> statement-breakpoint
ALTER TABLE "judges" ADD COLUMN "password_hash" text;--> statement-breakpoint
CREATE UNIQUE INDEX "judges_event_username_idx" ON "judges" USING btree ("event_id","username");