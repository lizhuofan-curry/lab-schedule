CREATE TABLE knowledge_shares (
  file_id text PRIMARY KEY REFERENCES task_files(id) ON DELETE CASCADE,
  audience text NOT NULL,
  group_id bigint REFERENCES groups(id) ON DELETE CASCADE,
  CONSTRAINT knowledge_audience CHECK (
    (audience = 'lab' AND group_id IS NULL) OR
    (audience = 'group' AND group_id IS NOT NULL)
  )
);
--> statement-breakpoint
CREATE INDEX knowledge_shares_group ON knowledge_shares(group_id);
