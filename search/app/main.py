from contextlib import asynccontextmanager
from threading import Event, Thread
from typing import Annotated
from uuid import UUID

import psycopg
from fastapi import FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pgvector.psycopg import register_vector
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool, PoolTimeout
from pydantic import BaseModel, StringConstraints

from .config import Settings
from .embeddings import E5
from .indexing import enqueue, run_worker
from .retrieval import search


class IndexRequest(BaseModel):
    workspace_id: UUID
    material_id: UUID


class SearchRequest(BaseModel):
    workspace_id: UUID
    folder_ids: list[UUID] | None = None
    query: Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)]


class Match(BaseModel):
    material_id: UUID
    page: int | None
    snippet: str | None
    pages: list[int] | None = None


class SearchResponse(BaseModel):
    items: list[Match]


def error(status: int, code: str, message: str):
    return JSONResponse(
        status_code=status, content={"error": {"code": code, "message": message}}
    )


def create_app(settings: Settings | None = None):
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        config = settings or Settings.from_env()
        model = E5(config.model_dir, config.model_threads)
        with ConnectionPool(
            config.documents_database_url,
            kwargs={"autocommit": True, "row_factory": dict_row},
            configure=register_vector,
            min_size=1,
            max_size=8,
            timeout=3,
            open=False,
        ) as pool:
            pool.wait(timeout=10)
            with pool.connection() as conn:
                conn.execute("SELECT 1 FROM search_index.fragments LIMIT 0")
            app.state.pool = pool
            app.state.config = config
            app.state.model = model
            stop = Event()
            worker = Thread(
                target=run_worker,
                args=(config, model, stop),
                name="search-index",
                daemon=True,
            )
            worker.start()
            try:
                yield
            finally:
                stop.set()
                worker.join()

    app = FastAPI(title="Учебная база знаний · Search", lifespan=lifespan)

    @app.exception_handler(RequestValidationError)
    def invalid_request(_request, _exc):
        return error(422, "invalid_request", "Некорректный запрос к Search")

    @app.exception_handler(psycopg.OperationalError)
    @app.exception_handler(PoolTimeout)
    def unavailable(_request, _exc):
        return error(503, "search_unavailable", "Поиск временно недоступен")

    @app.get("/health")
    def health(request: Request):
        with request.app.state.pool.connection() as conn:
            conn.execute("SELECT 1")
        return {"status": "ok"}

    @app.post("/internal/index", status_code=202, response_class=Response)
    def index(body: IndexRequest, request: Request):
        with request.app.state.pool.connection() as conn:
            if not enqueue(conn, body.workspace_id, body.material_id):
                return error(404, "material_not_found", "Материал не найден")
        return Response(status_code=202)

    @app.post("/internal/search", response_model=SearchResponse, response_model_exclude_unset=True)
    def find(body: SearchRequest, request: Request):
        state = request.app.state
        return {
            "items": search(
                state.pool,
                state.model,
                body.workspace_id,
                body.query,
                state.config.min_similarity,
                folder_ids=body.folder_ids,
            )
        }

    return app


app = create_app()
