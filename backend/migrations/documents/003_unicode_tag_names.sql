CREATE UNIQUE INDEX tags_workspace_name_unicode
    ON tags (workspace_id, lower(name COLLATE pg_c_utf8))
    NULLS NOT DISTINCT;

DROP INDEX tags_workspace_name;
