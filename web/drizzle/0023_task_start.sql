ALTER TABLE "task_rounds" ADD COLUMN "starts_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "task_rounds" ADD CONSTRAINT "task_round_start_before_deadline"
  CHECK ("deadline" IS NULL OR "starts_at" IS NULL OR "starts_at" < "deadline");
