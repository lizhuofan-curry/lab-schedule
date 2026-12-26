CREATE TABLE "assistant_action_drafts" (
  "id" serial PRIMARY KEY,
  "student_id" bigint NOT NULL REFERENCES "students"("id") ON DELETE CASCADE,
  "kind" varchar(32) NOT NULL,
  "status" varchar(16) NOT NULL DEFAULT 'pending',
  "payload" jsonb NOT NULL,
  "summary" jsonb NOT NULL,
  "result_meta" jsonb,
  "expires_at" timestamptz NOT NULL,
  "confirmed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "assistant_draft_kind_check" CHECK ("kind" IN ('create_task', 'create_work', 'mark_notifications_read')),
  CONSTRAINT "assistant_draft_status_check" CHECK ("status" IN ('pending', 'confirmed', 'cancelled', 'expired'))
);
--> statement-breakpoint
CREATE INDEX "assistant_draft_student_status_idx" ON "assistant_action_drafts" ("student_id", "status", "created_at");
--> statement-breakpoint
CREATE INDEX "assistant_draft_expires_idx" ON "assistant_action_drafts" ("expires_at");
