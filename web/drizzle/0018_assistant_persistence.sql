CREATE TABLE "assistant_conversations" (
  "id" serial PRIMARY KEY,
  "student_id" bigint NOT NULL REFERENCES "students"("id") ON DELETE CASCADE,
  "title" varchar(80) NOT NULL,
  "pinned" boolean NOT NULL DEFAULT false,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "assistant_conv_title_not_blank" CHECK (char_length(trim("title")) BETWEEN 1 AND 80)
);
--> statement-breakpoint
CREATE INDEX "assistant_conv_student_pin_updated_idx" ON "assistant_conversations" ("student_id", "pinned", "updated_at");
--> statement-breakpoint
CREATE TABLE "assistant_messages" (
  "id" serial PRIMARY KEY,
  "conversation_id" integer NOT NULL REFERENCES "assistant_conversations"("id") ON DELETE CASCADE,
  "student_id" bigint NOT NULL REFERENCES "students"("id") ON DELETE CASCADE,
  "question" text NOT NULL,
  "model" boolean NOT NULL DEFAULT false,
  "reply_text" text NOT NULL,
  "reply_meta" jsonb,
  "status" varchar(16) NOT NULL DEFAULT 'ok',
  "error" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "assistant_msg_status_check" CHECK ("status" IN ('pending', 'ok', 'failed'))
);
--> statement-breakpoint
CREATE INDEX "assistant_msg_conv_created_idx" ON "assistant_messages" ("conversation_id", "created_at", "id");
--> statement-breakpoint
CREATE INDEX "assistant_msg_student_idx" ON "assistant_messages" ("student_id");
--> statement-breakpoint
CREATE TABLE "assistant_daily_usage" (
  "student_id" bigint NOT NULL REFERENCES "students"("id") ON DELETE CASCADE,
  "usage_date" date NOT NULL,
  "model_calls" integer NOT NULL DEFAULT 0,
  "total_tokens" integer NOT NULL DEFAULT 0,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("student_id", "usage_date"),
  CONSTRAINT "assistant_usage_nonneg_check" CHECK ("model_calls" >= 0 AND "total_tokens" >= 0)
);
