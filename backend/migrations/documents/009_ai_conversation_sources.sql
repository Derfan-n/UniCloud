ALTER TABLE assistant_conversations
    DROP CONSTRAINT assistant_conversations_pkey,
    ALTER COLUMN folder_id DROP NOT NULL,
    ADD COLUMN material_id uuid,
    ADD FOREIGN KEY (workspace_id, material_id)
        REFERENCES materials(workspace_id, id) ON DELETE CASCADE,
    ADD CHECK (folder_id IS NULL OR material_id IS NULL),
    ADD UNIQUE NULLS NOT DISTINCT (workspace_id, folder_id, material_id);
