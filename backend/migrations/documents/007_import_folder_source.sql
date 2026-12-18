-- Private alternatives for names already published through a folder link.
-- Only the destination uses this identifier. No dependency on the source's lifetime.
ALTER TABLE folders ADD COLUMN import_source_folder_id uuid;
CREATE INDEX folders_import_source ON folders (workspace_id, subject_id, import_source_folder_id)
    WHERE import_source_folder_id IS NOT NULL;
