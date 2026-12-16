CREATE TABLE accounts (
    id uuid PRIMARY KEY,
    email text NOT NULL UNIQUE,
    password_hash text NOT NULL
);

CREATE TABLE workspaces (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
    name text NOT NULL
);

CREATE TABLE account_sessions (
    token_hash text PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);

CREATE TABLE share_links (
    id uuid PRIMARY KEY,
    workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    token text NOT NULL UNIQUE,
    revoked_at timestamptz
);

CREATE UNIQUE INDEX one_active_share_per_workspace
    ON share_links (workspace_id) WHERE revoked_at IS NULL;

CREATE TABLE reader_sessions (
    token_hash text PRIMARY KEY,
    expires_at timestamptz NOT NULL
);

CREATE TABLE reader_grants (
    reader_token_hash text NOT NULL REFERENCES reader_sessions(token_hash) ON DELETE CASCADE,
    share_link_id uuid NOT NULL REFERENCES share_links(id) ON DELETE CASCADE,
    PRIMARY KEY (reader_token_hash, share_link_id)
);
