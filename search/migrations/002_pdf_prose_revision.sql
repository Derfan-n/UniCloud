-- Refresh existing PDF embeddings without hiding their current search index.
-- Do not overwrite any existing job for the same material.
INSERT INTO search_index.jobs (workspace_id, material_id, index_revision, generation)
SELECT workspace_id, id, index_revision, gen_random_uuid()
FROM public.materials
WHERE file_type = 'pdf' AND status = 'ready'
ON CONFLICT (workspace_id, material_id) DO NOTHING;
