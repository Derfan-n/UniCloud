from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from . import access, assistant, chatgpt, folders, materials, organization
from .config import Settings
from .errors import install_error_handlers
from .state import State


def create_app(
    settings: Settings | None = None,
    search_transport: httpx.BaseTransport | None = None,
):
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        config = settings or Settings.from_env()
        config.storage_root.mkdir(parents=True, exist_ok=True)
        pool_options = {
            "min_size": 1,
            "max_size": 10,
            "kwargs": {"row_factory": dict_row},
        }
        with (
            ConnectionPool(
                config.users_database_url, open=False, name="users", **pool_options
            ) as users,
            ConnectionPool(
                config.documents_database_url,
                open=False,
                name="documents",
                **pool_options,
            ) as documents,
            httpx.Client(
                base_url=config.search_url,
                timeout=config.search_timeout,
                transport=search_transport,
                trust_env=False,
            ) as search,
        ):
            users.wait()
            documents.wait()
            app.state.services = State(config, users, documents, search)
            yield

    app = FastAPI(title="Учебная база знаний · Backend", lifespan=lifespan)
    app.include_router(access.router)
    app.include_router(materials.router)
    app.include_router(folders.router)
    app.include_router(organization.router)
    app.include_router(assistant.router)
    app.include_router(chatgpt.router)
    install_error_handlers(app)

    @app.middleware("http")
    async def browser_access(request: Request, call_next):
        if request.url.path.startswith("/api/"):
            config = request.app.state.services.settings
            if request.method in {"POST", "PATCH", "DELETE"}:
                origin = request.headers.get("origin")
                public_origin = (
                    config.public_base_url or str(request.base_url)
                ).rstrip("/")
                if origin and origin != public_origin:
                    return JSONResponse(
                        {
                            "error": {
                                "code": "invalid_origin",
                                "message": "Недопустимый источник запроса",
                            }
                        },
                        403,
                        headers={"Cache-Control": "private, no-store"},
                    )
            response = await call_next(request)
            response.headers["Cache-Control"] = "private, no-store"
            return response
        return await call_next(request)

    @app.get("/health", include_in_schema=False)
    def health():
        return {"status": "ok"}

    return app


app = create_app()
