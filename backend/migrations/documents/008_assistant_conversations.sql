CREATE TABLE assistant_conversations (
    workspace_id uuid NOT NULL,
    folder_id uuid NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
    revision bigint NOT NULL DEFAULT 0,
    turns jsonb NOT NULL DEFAULT '[]'::jsonb,
    PRIMARY KEY (workspace_id, folder_id)
);
