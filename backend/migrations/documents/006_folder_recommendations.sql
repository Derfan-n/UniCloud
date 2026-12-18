CREATE TABLE folder_proposal_decisions (
    workspace_id uuid NOT NULL,
    subject_id uuid NOT NULL,
    proposal_id text NOT NULL CHECK (length(proposal_id) = 64),
    status text NOT NULL CHECK (status IN ('snoozed', 'dismissed', 'accepted')),
    action_key text,
    result jsonb,
    PRIMARY KEY (workspace_id, subject_id, proposal_id),
    FOREIGN KEY (workspace_id, subject_id) REFERENCES subjects(workspace_id, id) ON DELETE CASCADE
);

CREATE TABLE folder_proposal_exclusions (
    workspace_id uuid NOT NULL,
    material_id uuid NOT NULL,
    work_key text NOT NULL,
    PRIMARY KEY (workspace_id, material_id, work_key),
    FOREIGN KEY (workspace_id, material_id) REFERENCES materials(workspace_id, id) ON DELETE CASCADE
);
