CREATE TABLE "assistant_model_calls" (
  "id" serial PRIMARY KEY,
  "student_id" bigint NOT NULL REFERENCES "students"("id") ON DELETE CASCADE,
  "started_at" timestamptz NOT NULL,
  "usage_date" date NOT NULL,
  "model" varchar(128) NOT NULL,
  "purpose" varchar(16) NOT NULL,
  "detail" boolean NOT NULL,
  "outcome" varchar(20) NOT NULL,
  "http_status" smallint,
  "duration_ms" integer NOT NULL,
  "total_tokens" integer,
  CONSTRAINT "assistant_calls_kind" CHECK ("purpose" IN ('chat','selector')),
  CONSTRAINT "assistant_calls_result" CHECK ("outcome" IN ('ok','fallback','cancelled','timeout','rate_limit','unavailable','truncated','length','error')),
  CONSTRAINT "assistant_calls_values" CHECK ("duration_ms" >= 0 AND "total_tokens" >= 0 AND "http_status" BETWEEN 100 AND 599)
);
--> statement-breakpoint
CREATE INDEX "assistant_calls_student_time_idx" ON "assistant_model_calls" ("student_id","started_at");
--> statement-breakpoint
CREATE INDEX "assistant_calls_date_idx" ON "assistant_model_calls" ("usage_date","id");
