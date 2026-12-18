import logging
from uuid import UUID

import httpx
from pydantic import BaseModel, PositiveInt, TypeAdapter

from .errors import error
from .state import State


logger = logging.getLogger(__name__)


class Match(BaseModel):
    material_id: UUID
    page: PositiveInt | None = None
    pages: list[PositiveInt] | None = None
    snippet: str | None = None


match_list = TypeAdapter(list[Match])


def request_indexing(state: State, rows: list[dict]) -> None:
    for row in rows:
        try:
            response = state.search.post(
                "/internal/index",
                json={
                    "workspace_id": str(row["workspace_id"]),
                    "material_id": str(row["id"]),
                },
            )
            if response.status_code == 202:
                continue
            logger.warning(
                "Search rejected indexing for %s (%s)", row["id"], response.status_code
            )
        except httpx.RequestError:
            logger.warning("Search unavailable for indexing %s", row["id"])
        with state.documents.connection() as conn:
            conn.execute(
                """
                UPDATE materials SET status = 'failed'
                WHERE workspace_id = %s AND id = %s AND index_revision = %s AND status = 'pending'
                """,
                (row["workspace_id"], row["id"], row["index_revision"]),
            )


def find_matches(
    state: State, workspace_id: UUID, query: str, *, folder_ids: list[UUID] | None = None
) -> list[Match]:
    payload = {"workspace_id": str(workspace_id), "query": query}
    if folder_ids is not None:
        payload["folder_ids"] = [str(folder_id) for folder_id in folder_ids]
    try:
        response = state.search.post("/internal/search", json=payload)
        response.raise_for_status()
    except httpx.HTTPError as exc:
        raise error(503, "search_unavailable", "Поиск временно недоступен") from exc

    try:
        result = response.json()
        matches = result["items"] if isinstance(result, dict) else result
        return match_list.validate_python(matches)
    except (ValueError, KeyError) as exc:
        raise error(
            502, "invalid_search_response", "Некорректный ответ поиска"
        ) from exc
