import os
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from backend.app.config import Settings as BackendSettings
from backend.app.main import create_app as create_backend
from backend.app.migrate import migrate as migrate_backend
from search.app.config import Settings
from search.app.main import create_app
from search.app.migrate import migrate


@dataclass
class Services:
    owner: TestClient
    friend: TestClient
    internal: TestClient
    settings: Settings


@pytest.fixture(scope="session")
def services(tmp_path_factory):
    users = os.environ.get("TEST_USERS_DATABASE_URL")
    documents = os.environ.get("TEST_DOCUMENTS_DATABASE_URL")
    if not users or not documents or users == documents:
        pytest.fail(
            "Set TEST_USERS_DATABASE_URL and TEST_DOCUMENTS_DATABASE_URL to separate test databases"
        )
    migrate_backend(users, "users")
    migrate_backend(documents, "documents")
    for _ in range(2):
        migrate(documents)
    storage = tmp_path_factory.mktemp("originals")
    settings = Settings(
        documents, storage, Path(os.environ.get("SEARCH_MODEL_DIR", "search/.model"))
    )
    with TestClient(create_app(settings)) as internal:

        def to_search(request):
            response = internal.request(
                request.method, request.url.path, content=request.content
            )
            return httpx.Response(response.status_code, content=response.content)

        backend = create_backend(
            BackendSettings(
                users, documents, storage, public_base_url="http://testserver"
            ),
            search_transport=httpx.MockTransport(to_search),
        )
        with TestClient(backend) as owner, closing(TestClient(backend)) as friend:
            yield Services(owner, friend, internal, settings)
