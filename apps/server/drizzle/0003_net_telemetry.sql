CREATE TABLE "health_samples" (
	"at" bigint PRIMARY KEY NOT NULL,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "net_events" (
	"id" text PRIMARY KEY NOT NULL,
	"office_id" text,
	"subject_id" text,
	"subject_name" text,
	"at" bigint NOT NULL,
	"kind" text NOT NULL,
	"severity" text NOT NULL,
	"source" text NOT NULL,
	"client" text,
	"duration_ms" integer,
	"reason" text,
	"detail" jsonb
);
--> statement-breakpoint
CREATE TABLE "rtc_samples" (
	"id" text PRIMARY KEY NOT NULL,
	"office_id" text NOT NULL,
	"subject_id" text NOT NULL,
	"at" bigint NOT NULL,
	"client" text,
	"rtt_ms" integer,
	"jitter_ms" integer,
	"in_loss" integer,
	"out_loss" integer,
	"conceal" integer,
	"out_kbps" integer,
	"transport" text,
	"quality" text,
	"limit" text,
	"ws_rtt_ms" integer,
	"net" text
);
--> statement-breakpoint
CREATE INDEX "net_events_office_idx" ON "net_events" USING btree ("office_id","at");--> statement-breakpoint
CREATE INDEX "net_events_at_idx" ON "net_events" USING btree ("at");--> statement-breakpoint
CREATE INDEX "rtc_samples_office_idx" ON "rtc_samples" USING btree ("office_id","at");