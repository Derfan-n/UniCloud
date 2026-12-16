CREATE TABLE subjects (
    id uuid PRIMARY KEY,
    workspace_id uuid NOT NULL,
    name text NOT NULL,
    UNIQUE (workspace_id, id)
);

CREATE TABLE tags (
    id text PRIMARY KEY,
    name text NOT NULL
);

INSERT INTO tags (id, name) VALUES
    ('lecture', 'лекция'),
    ('seminar', 'семинар'),
    ('notes', 'конспект'),
    ('lab-prep', 'подготовка к лабораторной'),
    ('report', 'отчёт');

CREATE TABLE materials (
    id uuid PRIMARY KEY,
    workspace_id uuid NOT NULL,
    subject_id uuid NOT NULL,
    tag_id text NOT NULL REFERENCES tags(id),
    title text NOT NULL,
    author text,
    file_type text NOT NULL CHECK (file_type IN ('pdf', 'jpg', 'png', 'docx', 'note')),
    storage_key text UNIQUE,
    note_text text,
    content_hash text NOT NULL,
    source_material_id uuid,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready', 'failed')),
    index_revision bigint NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, id),
    FOREIGN KEY (workspace_id, subject_id) REFERENCES subjects(workspace_id, id),
    CHECK (
        (file_type = 'note' AND note_text IS NOT NULL AND storage_key IS NULL)
        OR (file_type <> 'note' AND note_text IS NULL AND storage_key IS NOT NULL)
    )
);

CREATE UNIQUE INDEX materials_import_source
    ON materials (workspace_id, source_material_id) WHERE source_material_id IS NOT NULL;
CREATE INDEX materials_content_hash ON materials (workspace_id, content_hash);
CREATE INDEX materials_subject ON materials (workspace_id, subject_id);
