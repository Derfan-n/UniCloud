import json
import os
from contextlib import contextmanager
from dataclasses import dataclass
from shutil import copyfile
from uuid import uuid4

import httpx
import psycopg
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from psycopg import sql
from psycopg.conninfo import make_conninfo

from app import migrate as migrations
from app.config import Settings
from app.main import create_app


class SearchStub:
    def __init__(self):
        self.indexes: list[dict] = []
        self.queries: list[dict] = []
        self.matches: list[dict] = []
        self.index_status = 202
        self.search_status = 200

    def handle(self, request: httpx.Request) -> httpx.Response:
        payload = json.loads(request.content)
        if request.url.path == "/internal/index":
            self.indexes.append(payload)
            return httpx.Response(self.index_status)
        assert request.url.path == "/internal/search"
        self.queries.append(payload)
        return httpx.Response(self.search_status, json={"items": self.matches})


@dataclass
class Scenario:
    owner: TestClient
    app: FastAPI
    search: SearchStub
    settings: Settings

    def browser(self, **kwargs) -> TestClient:
        return TestClient(self.app, **kwargs)


@pytest.fixture(scope="session")
def database_urls():
    users = os.environ.get("TEST_USERS_DATABASE_URL")
    documents = os.environ.get("TEST_DOCUMENTS_DATABASE_URL")
    if not users or not documents or users == documents:
        pytest.fail(
            "Set TEST_USERS_DATABASE_URL and TEST_DOCUMENTS_DATABASE_URL to two test databases"
        )
    for url, target in ((users, "users"), (documents, "documents")):
        migrations.migrate(url, target)
        migrations.migrate(url, target)
    return users, documents


@contextmanager
def serve_scenario(database_urls, storage_root):
    settings = Settings(
        *database_urls,
        storage_root=storage_root,
        public_base_url="http://testserver",
        max_upload_bytes=1024 * 1024,
    )
    search = SearchStub()
    app = create_app(settings, search_transport=httpx.MockTransport(search.handle))
    with TestClient(app) as owner:
        yield Scenario(owner, app, search, settings)


@pytest.fixture
def scenario(database_urls, tmp_path):
    with serve_scenario(database_urls, tmp_path) as running:
        yield running


@pytest.fixture
def legacy_scenario(database_urls, tmp_path, monkeypatch):
    users, documents = database_urls
    schema = f"tag_upgrade_{uuid4().hex}"
    legacy_documents = make_conninfo(documents, options=f"-csearch_path={schema}")
    legacy_migrations = tmp_path / "migrations"
    (legacy_migrations / "documents").mkdir(parents=True)
    for path in (migrations.MIGRATIONS / "documents").glob("00[1-3]_*.sql"):
        copyfile(path, legacy_migrations / "documents" / path.name)

    identifier = sql.Identifier(schema)
    with psycopg.connect(documents, autocommit=True) as conn:
        conn.execute(sql.SQL("CREATE SCHEMA {}").format(identifier))
        try:
            with monkeypatch.context() as legacy:
                legacy.setattr(migrations, "MIGRATIONS", legacy_migrations)
                migrations.migrate(legacy_documents, "documents")
            with serve_scenario(
                (users, legacy_documents), tmp_path / "originals"
            ) as running:
                yield running
        finally:
            conn.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(identifier))
