ALTER TABLE assistant_conversations
    DROP CONSTRAINT assistant_conversations_workspace_id_folder_id_material_id_key,
    ADD COLUMN material_ids uuid[] NOT NULL DEFAULT '{}',
    ADD CHECK (cardinality(material_ids) = 0 OR (
        folder_id IS NULL AND material_id IS NULL AND cardinality(material_ids) BETWEEN 2 AND 100
    )),
    ADD UNIQUE NULLS NOT DISTINCT (workspace_id, folder_id, material_id, material_ids);
