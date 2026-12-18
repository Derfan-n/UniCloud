-- Copy only shared tags referenced by a material, once per workspace and name.
INSERT INTO tags (id, name, workspace_id)
SELECT replace(gen_random_uuid()::text, '-', ''), used.name, used.workspace_id
FROM (
    SELECT DISTINCT m.workspace_id, t.name
    FROM materials AS m
    JOIN tags AS t ON t.id = m.tag_id
    WHERE t.workspace_id IS NULL
) AS used
ON CONFLICT (workspace_id, lower(name COLLATE pg_c_utf8)) DO NOTHING;

UPDATE materials AS m
SET tag_id = personal.id
FROM tags AS shared
JOIN tags AS personal
    ON personal.workspace_id IS NOT NULL
    AND lower(personal.name COLLATE pg_c_utf8) = lower(shared.name COLLATE pg_c_utf8)
WHERE shared.workspace_id IS NULL
    AND m.tag_id = shared.id
    AND personal.workspace_id = m.workspace_id;

DELETE FROM tags WHERE workspace_id IS NULL;

ALTER TABLE tags
    ALTER COLUMN workspace_id SET NOT NULL,
    ADD CONSTRAINT tags_workspace_id_id_key UNIQUE (workspace_id, id);

ALTER TABLE materials
    DROP CONSTRAINT materials_tag_id_fkey,
    ALTER COLUMN tag_id DROP NOT NULL,
    ALTER COLUMN created_at SET DEFAULT clock_timestamp(),
    ADD CONSTRAINT materials_workspace_tag_fkey
        FOREIGN KEY (workspace_id, tag_id) REFERENCES tags (workspace_id, id);
