import json
import os
from dataclasses import dataclass

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.migrate import migrate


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
        migrate(url, target)
        migrate(url, target)
    return users, documents


@pytest.fixture
def scenario(database_urls, tmp_path):
    settings = Settings(
        *database_urls,
        storage_root=tmp_path,
        public_base_url="http://testserver",
        max_upload_bytes=1024 * 1024,
    )
    search = SearchStub()
    app = create_app(settings, search_transport=httpx.MockTransport(search.handle))
    with TestClient(app) as owner:
        yield Scenario(owner, app, search, settings)
