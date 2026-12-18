CREATE TABLE friend_links (
    account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    share_link_id uuid NOT NULL REFERENCES share_links(id) ON DELETE CASCADE,
    name text NOT NULL,
    saved_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (account_id, share_link_id)
);
