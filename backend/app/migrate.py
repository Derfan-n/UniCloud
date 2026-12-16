import os
from pathlib import Path

import psycopg


MIGRATIONS = Path(__file__).resolve().parents[1] / "migrations"


def migrate(database_url: str, target: str) -> None:
    with psycopg.connect(database_url) as conn:
        conn.execute(
            "SELECT pg_advisory_xact_lock(hashtext(%s))", (f"backend:{target}",)
        )
        conn.execute("""
            CREATE TABLE IF NOT EXISTS backend_migrations (
                target text NOT NULL, version text NOT NULL,
                PRIMARY KEY (target, version)
            )
        """)
        for path in sorted((MIGRATIONS / target).glob("*.sql")):
            applied = conn.execute(
                "SELECT 1 FROM backend_migrations WHERE target = %s AND version = %s",
                (target, path.name),
            ).fetchone()
            if applied is None:
                conn.execute(path.read_text(encoding="utf-8"))
                conn.execute(
                    "INSERT INTO backend_migrations (target, version) VALUES (%s, %s)",
                    (target, path.name),
                )
                print(f"{target}: {path.name}", flush=True)


if __name__ == "__main__":
    migrate(os.environ["USERS_DATABASE_URL"], "users")
    migrate(os.environ["DOCUMENTS_DATABASE_URL"], "documents")
