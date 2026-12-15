CREATE TABLE "blocks" (
	"index" integer PRIMARY KEY,
	"timestamp" text NOT NULL,
	"filename" text NOT NULL,
	"file_hash" text NOT NULL,
	"previous_hash" text NOT NULL,
	"current_hash" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "evidence" (
	"id" serial PRIMARY KEY,
	"case_id" text NOT NULL,
	"investigator" text NOT NULL,
	"description" text NOT NULL,
	"filename" text NOT NULL,
	"file_hash" text NOT NULL,
	"block_index" integer,
	"upload_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "evidence_case_id_idx" ON "evidence" ("case_id");