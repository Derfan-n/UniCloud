CREATE TABLE subjects (id TEXT PRIMARY KEY, workspace TEXT NOT NULL, name TEXT NOT NULL);
--> statement-breakpoint
CREATE INDEX subject_owner ON subjects(workspace);
--> statement-breakpoint
CREATE TABLE materials (
  id TEXT PRIMARY KEY, workspace TEXT NOT NULL, subject_id TEXT NOT NULL,
  title TEXT NOT NULL, tag_id TEXT NOT NULL, author TEXT, file_type TEXT NOT NULL,
  note_text TEXT, pages TEXT NOT NULL, object_key TEXT, digest TEXT NOT NULL, source_id TEXT,
  UNIQUE (workspace,source_id)
);
--> statement-breakpoint
CREATE INDEX material_contents ON materials(workspace,digest);
--> statement-breakpoint
CREATE TABLE shares (workspace TEXT PRIMARY KEY, token_key TEXT UNIQUE NOT NULL);
