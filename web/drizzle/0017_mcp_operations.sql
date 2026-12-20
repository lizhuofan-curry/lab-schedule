CREATE TABLE "mcp_operations" (
  "id" text PRIMARY KEY,
  "owner_id" bigint NOT NULL REFERENCES "students"("id") ON DELETE CASCADE,
  "source_session" text NOT NULL REFERENCES "session"("id") ON DELETE CASCADE,
  "action" text NOT NULL,
  "request_hash" text NOT NULL,
  "preview_hash" text NOT NULL,
  "payload" jsonb,
  "result" jsonb,
  "expires_at" timestamptz NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "mcp_state_check" CHECK (("payload" IS NULL) <> ("result" IS NULL))
);
--> statement-breakpoint
CREATE INDEX "mcp_owner_idx" ON "mcp_operations" ("owner_id");
--> statement-breakpoint
CREATE INDEX "mcp_source_idx" ON "mcp_operations" ("source_session");
--> statement-breakpoint
CREATE INDEX "mcp_expiry_idx" ON "mcp_operations" ("expires_at");
