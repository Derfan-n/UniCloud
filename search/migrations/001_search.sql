CREATE EXTENSION IF NOT EXISTS vector;
CREATE SCHEMA search_index;

CREATE TEXT SEARCH CONFIGURATION search_index.study (COPY = pg_catalog.russian);
ALTER TEXT SEARCH CONFIGURATION search_index.study
    ALTER MAPPING FOR asciiword, asciihword, hword_asciipart WITH pg_catalog.english_stem;

CREATE FUNCTION search_index.normalize(text) RETURNS text
    LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
    RETURN translate($1, 'ёЁ', 'еЕ');

CREATE TABLE search_index.jobs (
    workspace_id uuid NOT NULL,
    material_id uuid NOT NULL,
    index_revision bigint NOT NULL,
    generation uuid NOT NULL,
    queued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (workspace_id, material_id),
    FOREIGN KEY (workspace_id, material_id) REFERENCES public.materials(workspace_id, id)
        ON DELETE CASCADE
);
CREATE INDEX search_jobs_order ON search_index.jobs (queued_at, generation);

CREATE TABLE search_index.fragments (
    workspace_id uuid NOT NULL,
    material_id uuid NOT NULL,
    ordinal integer NOT NULL CHECK (ordinal >= 0),
    index_revision bigint NOT NULL,
    page integer CHECK (page > 0),
    content text,
    terms tsvector NOT NULL,
    embedding vector(384) NOT NULL,
    PRIMARY KEY (workspace_id, material_id, ordinal),
    FOREIGN KEY (workspace_id, material_id) REFERENCES public.materials(workspace_id, id)
        ON DELETE CASCADE,
    CHECK ((ordinal = 0 AND page IS NULL AND content IS NULL) OR
           (ordinal > 0 AND content IS NOT NULL))
);
CREATE INDEX search_fragments_terms ON search_index.fragments USING gin (terms);
