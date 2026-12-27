-- Existing calls and applications that only report total_tokens remain valid.
ALTER TABLE "assistant_model_calls"
  ADD COLUMN "prompt_tokens" integer,
  ADD COLUMN "completion_tokens" integer,
  ADD COLUMN "cached_tokens" integer,
  ADD CONSTRAINT "assistant_calls_breakdown" CHECK (
    (prompt_tokens IS NULL AND completion_tokens IS NULL AND cached_tokens IS NULL)
    OR (total_tokens IS NOT NULL AND prompt_tokens IS NOT NULL AND completion_tokens IS NOT NULL
        AND prompt_tokens >= 0 AND completion_tokens >= 0
        AND prompt_tokens::bigint + completion_tokens = total_tokens
        AND (cached_tokens IS NULL OR cached_tokens BETWEEN 0 AND prompt_tokens))
  );
