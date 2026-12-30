CREATE TABLE knowledge_versions (
  series_id text NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  file_id text UNIQUE REFERENCES task_files(id) ON DELETE SET NULL,
  PRIMARY KEY (series_id, version)
);
