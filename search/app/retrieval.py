import re
from uuid import UUID

from .embeddings import E5


RESULT_LIMIT = 30
SNIPPET_LENGTH = 220

# Rank per material in each channel before fusion. A long document with many
# relevant chunks should occupy one result slot, and only the best chunk is shown.
SEARCH_SQL = """
    WITH query_terms AS (
        SELECT websearch_to_tsquery('search_index.study', search_index.normalize(%(query)s)) AS terms
    ), lexical_hits AS (
        SELECT f.material_id, f.ordinal, f.page, f.content, ts_rank_cd(f.terms, q.terms) AS score
        FROM search_index.fragments AS f
        JOIN public.materials AS m ON (m.workspace_id, m.id) = (f.workspace_id, f.material_id)
        CROSS JOIN query_terms AS q
        WHERE f.workspace_id = %(workspace)s AND m.status = 'ready'
          AND f.index_revision = m.index_revision AND f.terms @@ q.terms
    ), lexical_best AS (
        SELECT DISTINCT ON (material_id) material_id, page, content,
               max(score) OVER (PARTITION BY material_id) AS score
        FROM lexical_hits
        ORDER BY material_id, (ordinal > 0) DESC, lexical_hits.score DESC, ordinal
    ), lexical AS (
        SELECT *, row_number() OVER (ORDER BY score DESC, material_id) AS rank FROM lexical_best
    ), vector_hits AS MATERIALIZED (
        SELECT f.material_id, f.ordinal, f.page, f.content,
               f.embedding <=> %(embedding)s AS distance
        FROM search_index.fragments AS f
        JOIN public.materials AS m ON (m.workspace_id, m.id) = (f.workspace_id, f.material_id)
        WHERE f.workspace_id = %(workspace)s AND m.status = 'ready'
          AND f.index_revision = m.index_revision
    ), vector_best AS (
        SELECT DISTINCT ON (material_id) material_id, page, content, distance
        FROM vector_hits WHERE distance <= 1 - %(min_similarity)s
        ORDER BY material_id, distance, ordinal
    ), semantic AS (
        SELECT *, row_number() OVER (ORDER BY distance, material_id) AS rank FROM vector_best
    )
    SELECT coalesce(l.material_id, s.material_id) AS material_id,
           CASE WHEN l.material_id IS NOT NULL THEN l.page ELSE s.page END AS page,
           CASE WHEN l.material_id IS NOT NULL THEN l.content ELSE s.content END AS content
    FROM lexical AS l FULL OUTER JOIN semantic AS s USING (material_id)
    ORDER BY coalesce(2.0 / (20 + l.rank), 0) + coalesce(1.0 / (20 + s.rank), 0) DESC,
             coalesce(l.rank, s.rank), material_id
    LIMIT %(limit)s
    """


def snippet(text: str | None, query: str) -> str | None:
    if not text or len(text) <= SNIPPET_LENGTH:
        return text
    normalized = text.lower().replace("ё", "е")
    words = sorted(
        set(re.findall(r"\w+", query.lower().replace("ё", "е"))),
        key=lambda word: (-len(word), word),
    )
    position = next((normalized.find(word) for word in words if word in normalized), 0)
    start = max(0, min(position - 55, len(text) - SNIPPET_LENGTH + 1))
    end = start + SNIPPET_LENGTH - bool(start)
    if end < len(text):
        end -= 1
    return (
        ("…" if start else "")
        + text[start:end].strip()
        + ("…" if end < len(text) else "")
    )


def search(pool, model: E5, workspace_id: UUID, query: str, min_similarity: float):
    query = query.replace("\0", " ")
    if not any(char.isalnum() for char in query):
        return []
    embedding = model.query(query)
    with pool.connection() as conn:
        rows = conn.execute(
            SEARCH_SQL,
            {
                "workspace": workspace_id,
                "query": query,
                "embedding": embedding,
                "min_similarity": min_similarity,
                "limit": RESULT_LIMIT,
            },
        ).fetchall()
    return [
        {
            "material_id": row["material_id"],
            "page": row["page"],
            "snippet": snippet(row["content"], query),
        }
        for row in rows
    ]
