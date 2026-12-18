import logging
from threading import Event
from uuid import UUID, uuid4

import numpy as np
import psycopg
from pgvector.psycopg import register_vector
from psycopg.rows import dict_row

from .config import Settings
from .embeddings import E5
from .extract import OCR, extract


logger = logging.getLogger(__name__)


NEXT_JOB = """
    SELECT j.workspace_id, j.material_id, j.index_revision, j.generation,
           m.index_revision AS material_revision, m.title, m.author, m.file_type,
           m.storage_key, m.note_text, s.name AS subject, t.name AS tag
    FROM search_index.jobs AS j
    JOIN public.materials AS m ON (m.workspace_id, m.id) = (j.workspace_id, j.material_id)
    JOIN public.subjects AS s ON (s.workspace_id, s.id) = (m.workspace_id, m.subject_id)
    LEFT JOIN public.tags AS t ON t.id = m.tag_id
      AND (t.workspace_id = m.workspace_id OR t.workspace_id IS NULL)
    ORDER BY j.queued_at, j.generation LIMIT 1
    """

INSERT_FRAGMENT = """
    INSERT INTO search_index.fragments
        (workspace_id, material_id, index_revision, ordinal, page, content, terms, embedding)
    VALUES (%(workspace_id)s, %(material_id)s, %(index_revision)s, %(ordinal)s, %(page)s,
            %(content)s, CASE WHEN %(ordinal)s = 0 THEN
                setweight(to_tsvector('search_index.study', search_index.normalize(%(title)s)), 'A') ||
                setweight(to_tsvector('search_index.study', search_index.normalize(%(author)s)), 'A') ||
                setweight(to_tsvector('search_index.study', search_index.normalize(%(subject)s)), 'B') ||
                setweight(to_tsvector('search_index.study', search_index.normalize(%(tag)s)), 'B')
            ELSE to_tsvector('search_index.study', search_index.normalize(%(content)s)) END,
            %(embedding)s)
    """


def enqueue(conn, workspace_id: UUID, material_id: UUID) -> bool:
    with conn.transaction():
        row = conn.execute(
            """
            UPDATE public.materials SET status = 'pending'
            WHERE workspace_id = %s AND id = %s RETURNING index_revision
            """,
            (workspace_id, material_id),
        ).fetchone()
        if row is None:
            return False
        conn.execute(
            """
            INSERT INTO search_index.jobs (workspace_id, material_id, index_revision, generation)
            VALUES (%s, %s, %s, %s)
            ON CONFLICT (workspace_id, material_id) DO UPDATE SET
                index_revision = EXCLUDED.index_revision, generation = EXCLUDED.generation,
                queued_at = EXCLUDED.queued_at
            """,
            (workspace_id, material_id, row["index_revision"], uuid4()),
        )
    return True


def build_fragments(job: dict, settings: Settings, model: E5, ocr: OCR):
    metadata = {
        field: job[field] or "" for field in ("title", "author", "subject", "tag")
    }
    fragments = [(None, None)]
    contexts = {}
    for source in extract(job, settings.storage_root, ocr):
        chunks = list(model.chunks(source.content))
        # Never blend a full-page context into a particular chunk of a long page.
        # For short digital pages use full-page and explanatory-prose views.
        if len(chunks) == 1 and source.prose:
            prose = " ".join(source.prose.split())
            if prose != chunks[0]:
                contexts[len(fragments)] = prose
        fragments.extend((source.page, chunk) for chunk in chunks)
    texts = ["\n".join(metadata.values()), *(text for _, text in fragments[1:])]
    embeddings = list(model.passages(texts))
    for ordinal, prose in zip(contexts, model.passages(list(contexts.values())), strict=True):
        composite = 0.25 * embeddings[ordinal] + 0.75 * prose
        embeddings[ordinal] = composite / np.linalg.norm(composite)
    return [
        dict(
            job,
            **metadata,
            ordinal=ordinal,
            page=page,
            content=text,
            embedding=embedding,
        )
        for ordinal, ((page, text), embedding) in enumerate(
            zip(fragments, embeddings, strict=True)
        )
    ]


def finish(conn, job: dict, fragments: list[dict] | None):
    key = (job["workspace_id"], job["material_id"])
    with conn.transaction():
        row = conn.execute(
            "SELECT index_revision, status FROM public.materials "
            "WHERE workspace_id = %s AND id = %s FOR UPDATE",
            key,
        ).fetchone()
        if row is None:
            return
        removed = conn.execute(
            "DELETE FROM search_index.jobs WHERE workspace_id = %s AND material_id = %s AND generation = %s",
            (*key, job["generation"]),
        )
        if removed.rowcount == 0 or row["index_revision"] != job["index_revision"]:
            return
        # A failed background refresh must not replace a usable ready index.
        if fragments is None and row["status"] == "ready":
            return
        conn.execute(
            "DELETE FROM search_index.fragments WHERE workspace_id = %s AND material_id = %s",
            key,
        )
        if fragments is not None:
            with conn.cursor() as cursor:
                cursor.executemany(INSERT_FRAGMENT, fragments)
        conn.execute(
            "UPDATE public.materials SET status = %s WHERE workspace_id = %s AND id = %s",
            ("ready" if fragments is not None else "failed", *key),
        )


def run_worker(settings: Settings, model: E5, stop: Event):
    ocr = OCR(settings)
    while not stop.is_set():
        try:
            with psycopg.connect(
                settings.documents_database_url,
                autocommit=True,
                row_factory=dict_row,
                connect_timeout=3,
            ) as conn:
                register_vector(conn)
                # One worker drains the durable queue, even with multiple API replicas.
                elected = conn.execute(
                    "SELECT pg_try_advisory_lock(hashtextextended('mvp:search:index-worker', 0)) AS elected"
                ).fetchone()["elected"]
                if elected:
                    drain_jobs(conn, settings, model, ocr, stop)
        except psycopg.Error:
            logger.exception("Index worker database error")
        stop.wait(1)


def drain_jobs(conn, settings: Settings, model: E5, ocr: OCR, stop: Event):
    while not stop.is_set():
        job = conn.execute(NEXT_JOB).fetchone()
        if job is None:
            stop.wait(0.25)
            continue
        fragments = None
        if job["material_revision"] == job["index_revision"]:
            try:
                fragments = build_fragments(job, settings, model, ocr)
            except Exception as exc:
                # Parser exceptions can contain private text or filesystem paths.
                logger.error(
                    "Indexing %s failed: %s", job["material_id"], type(exc).__name__
                )
        finish(conn, job, fragments)
