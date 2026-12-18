-- The folder lives in the separate documents database. Access checks verify
-- the live folder on every request rather than relying on a cross-database FK.
ALTER TABLE share_links ADD COLUMN folder_id uuid;

DROP INDEX one_active_share_per_workspace;
CREATE UNIQUE INDEX one_active_share_per_workspace
    ON share_links (workspace_id) WHERE revoked_at IS NULL AND folder_id IS NULL;
CREATE UNIQUE INDEX one_active_share_per_folder
    ON share_links (workspace_id, folder_id)
    WHERE revoked_at IS NULL AND folder_id IS NOT NULL;
