CREATE INDEX material_object ON materials(object_key);
--> statement-breakpoint
CREATE TABLE pending_file_deletes (object_key TEXT PRIMARY KEY NOT NULL);
