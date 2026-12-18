CREATE TABLE folders (
    id uuid PRIMARY KEY,
    workspace_id uuid NOT NULL,
    subject_id uuid NOT NULL,
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 200),
    UNIQUE (workspace_id, subject_id, id),
    FOREIGN KEY (workspace_id, subject_id) REFERENCES subjects(workspace_id, id)
        ON DELETE CASCADE
);

CREATE UNIQUE INDEX folders_subject_name
    ON folders (workspace_id, subject_id, lower(name COLLATE pg_c_utf8));

ALTER TABLE materials
    ADD COLUMN folder_id uuid,
    ADD COLUMN original_filename text,
    ADD COLUMN folder_choice_explicit boolean NOT NULL DEFAULT false,
    ADD FOREIGN KEY (workspace_id, subject_id, folder_id)
        REFERENCES folders(workspace_id, subject_id, id)
        ON DELETE SET NULL (folder_id);

CREATE INDEX materials_folder ON materials (workspace_id, folder_id)
    WHERE folder_id IS NOT NULL;

CREATE TABLE folder_move_requests (
    workspace_id uuid NOT NULL,
    request_id uuid NOT NULL,
    payload jsonb NOT NULL,
    result jsonb NOT NULL,
    PRIMARY KEY (workspace_id, request_id)
);
