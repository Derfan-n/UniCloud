-- NULL marks the five shared tags shipped with the application.
ALTER TABLE tags ADD COLUMN workspace_id uuid;
CREATE UNIQUE INDEX tags_workspace_name ON tags (workspace_id, lower(name));
