CREATE TABLE knowledge_labels (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  student_id bigint NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('folder', 'tag')),
  name text NOT NULL CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 32),
  CONSTRAINT knowledge_labels_owner UNIQUE (student_id, kind, id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX knowledge_labels_name ON knowledge_labels(student_id, kind, lower(name));
--> statement-breakpoint
CREATE TABLE knowledge_file_labels (
  student_id bigint NOT NULL,
  kind text NOT NULL,
  label_id bigint NOT NULL,
  file_id text NOT NULL REFERENCES task_files(id) ON DELETE CASCADE,
  PRIMARY KEY (student_id, kind, label_id, file_id),
  CONSTRAINT knowledge_label_owner_fk FOREIGN KEY (student_id, kind, label_id)
    REFERENCES knowledge_labels(student_id, kind, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX knowledge_labels_file ON knowledge_file_labels(file_id, student_id);
--> statement-breakpoint
CREATE UNIQUE INDEX knowledge_one_folder ON knowledge_file_labels(student_id, file_id) WHERE kind = 'folder';
--> statement-breakpoint
CREATE TABLE knowledge_favorites (
  student_id bigint NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  file_id text NOT NULL REFERENCES task_files(id) ON DELETE CASCADE,
  PRIMARY KEY (student_id, file_id)
);
--> statement-breakpoint
CREATE INDEX knowledge_favorites_file ON knowledge_favorites(file_id);
