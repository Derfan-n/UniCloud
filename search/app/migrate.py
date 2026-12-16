import os
from pathlib import Path

import psycopg


MIGRATIONS = Path(__file__).resolve().parents[1] / "migrations"


def migrate(database_url: str):
    with psycopg.connect(database_url) as conn:
        conn.execute("SELECT pg_advisory_xact_lock(hashtext('mvp:search:migrations'))")
        conn.execute("""
            CREATE TABLE IF NOT EXISTS public.search_migrations (version text PRIMARY KEY)
            """)
        for path in sorted(MIGRATIONS.glob("*.sql")):
            if conn.execute(
                "SELECT 1 FROM public.search_migrations WHERE version = %s",
                (path.name,),
            ).fetchone():
                continue
            conn.execute(path.read_text(encoding="utf-8"))
            conn.execute(
                "INSERT INTO public.search_migrations VALUES (%s)", (path.name,)
            )
            print(f"search: {path.name}", flush=True)


if __name__ == "__main__":
    migrate(os.environ["DOCUMENTS_DATABASE_URL"])
