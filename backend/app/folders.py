from typing import Annotated
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Response
from fastapi.encoders import jsonable_encoder
from psycopg.errors import UniqueViolation
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field, StringConstraints, model_validator

from .access import Services, owner_access, workspace_access
from .errors import error, not_found


router = APIRouter(prefix="/api/workspaces/{workspace_id}")
Name = Annotated[str, StringConstraints(
    strip_whitespace=True, min_length=1, max_length=200, pattern=r"^[^\x00-\x1f]+$"
)]
Workspace = Annotated[dict, Depends(workspace_access)]
Owners = [Depends(owner_access)]


class FolderName(BaseModel):
    name: Name


class FolderCreate(FolderName):
    subject_id: UUID


class FolderMove(BaseModel):
    subject_id: UUID
    material_ids: Annotated[list[UUID], Field(min_length=1, max_length=100)]
    request_id: UUID
    folder_id: UUID | None = None
    name: Name | None = None
    expected_folders: dict[UUID, UUID | None] | None = None

    @model_validator(mode="after")
    def valid_move(self):
        if self.folder_id is not None and self.name is not None:
            raise ValueError("Укажите либо папку, либо название новой папки")
        selected = set(self.material_ids)
        if len(selected) != len(self.material_ids):
            raise ValueError("Список материалов содержит повторы")
        if self.expected_folders is not None and set(self.expected_folders) != selected:
            raise ValueError("Укажите исходную папку каждого выбранного материала")
        return self


def serialize_creates(conn, workspace_id: UUID) -> None:
    """Order organization changes and source/destination imports consistently."""
    conn.execute(
        "SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", (str(workspace_id),)
    )


def get_folder(conn, workspace_id, folder_id, *, subject_id=None, lock=False):
    # The scalar count leaves the folder row lockable.
    row = conn.execute(
        """
        SELECT f.id, f.subject_id, f.name,
               (SELECT count(*) FROM materials m
                WHERE m.workspace_id = f.workspace_id AND m.folder_id = f.id) AS material_count
        FROM folders f WHERE f.workspace_id = %s AND f.id = %s
              AND (%s::uuid IS NULL OR f.subject_id = %s)
        """ + (" FOR NO KEY UPDATE OF f" if lock else ""),
        (workspace_id, folder_id, subject_id, subject_id),
    ).fetchone()
    if row is None:
        raise not_found()
    return row


def insert_folder(conn, workspace_id, subject_id, name):
    if conn.execute(
        "SELECT 1 FROM subjects WHERE workspace_id = %s AND id = %s",
        (workspace_id, subject_id),
    ).fetchone() is None:
        raise not_found()
    try:
        return conn.execute(
            """
            INSERT INTO folders (id, workspace_id, subject_id, name)
            VALUES (%s, %s, %s, %s)
            RETURNING id, subject_id, name, 0 AS material_count
            """,
            (uuid4(), workspace_id, subject_id, name),
        ).fetchone()
    except UniqueViolation as exc:
        raise error(409, "folder_name_in_use", "В предмете уже есть папка с таким названием") from exc


def list_visible_folders(conn, workspace_id, folder_ids=None, subject_id=None):
    return conn.execute(
        """
        SELECT f.id, f.subject_id, f.name, count(m.id) AS material_count
        FROM folders f LEFT JOIN materials m
          ON m.workspace_id = f.workspace_id AND m.folder_id = f.id
        WHERE f.workspace_id = %s
          AND (%s::uuid[] IS NULL OR f.id = ANY(%s))
          AND (%s::uuid IS NULL OR f.subject_id = %s)
        GROUP BY f.id
        ORDER BY lower(f.name COLLATE pg_c_utf8), f.id
        """,
        (workspace_id, folder_ids, folder_ids, subject_id, subject_id),
    ).fetchall()


@router.get("/folders")
def list_folders(workspace_id: UUID, workspace: Workspace, state: Services, subject_id: UUID | None = None):
    with state.documents.connection() as conn:
        return list_visible_folders(conn, workspace_id, workspace.get("folder_ids"), subject_id)


@router.post("/folders", status_code=201, dependencies=Owners)
def create_folder(workspace_id: UUID, body: FolderCreate, state: Services):
    with state.documents.connection() as conn:
        serialize_creates(conn, workspace_id)
        return insert_folder(conn, workspace_id, body.subject_id, body.name)


@router.patch("/folders/{folder_id}", dependencies=Owners)
def rename_folder(workspace_id: UUID, folder_id: UUID, body: FolderName, state: Services):
    with state.documents.connection() as conn:
        serialize_creates(conn, workspace_id)
        get_folder(conn, workspace_id, folder_id)
        try:
            conn.execute(
                "UPDATE folders SET name = %s WHERE workspace_id = %s AND id = %s",
                (body.name, workspace_id, folder_id),
            )
        except UniqueViolation as exc:
            raise error(409, "folder_name_in_use", "В предмете уже есть папка с таким названием") from exc
        return get_folder(conn, workspace_id, folder_id)


@router.delete("/folders/{folder_id}", status_code=204, dependencies=Owners)
def delete_folder(workspace_id: UUID, folder_id: UUID, state: Services):
    with state.documents.connection() as conn:
        serialize_creates(conn, workspace_id)
        get_folder(conn, workspace_id, folder_id)
        conn.execute(
            "UPDATE materials SET folder_choice_explicit = true WHERE workspace_id = %s AND folder_id = %s",
            (workspace_id, folder_id),
        )
        conn.execute("DELETE FROM folders WHERE workspace_id = %s AND id = %s", (workspace_id, folder_id))
    return Response(status_code=204)


@router.post("/folders/move", dependencies=Owners)
def move_materials(workspace_id: UUID, body: FolderMove, state: Services):
    payload = body.model_dump(mode="json", exclude={"request_id"})
    payload["material_ids"].sort()
    with state.documents.connection() as conn:
        serialize_creates(conn, workspace_id)
        replay = conn.execute(
            "SELECT payload, result FROM folder_move_requests WHERE workspace_id = %s AND request_id = %s",
            (workspace_id, body.request_id),
        ).fetchone()
        if replay:
            if replay["payload"] != payload:
                raise error(409, "move_request_conflict", "Этот запрос уже использован для другого переноса")
            return replay["result"]

        selection = conn.execute(
            """
            SELECT id, folder_id FROM materials
            WHERE workspace_id = %s AND subject_id = %s AND id = ANY(%s)
            ORDER BY id FOR NO KEY UPDATE
            """,
            (workspace_id, body.subject_id, body.material_ids),
        ).fetchall()
        if len(selection) != len(body.material_ids):
            raise error(409, "materials_changed", "Некоторые материалы удалены или перенесены. Обновите список")
        if body.expected_folders is not None and any(
            row["folder_id"] != body.expected_folders[row["id"]] for row in selection
        ):
            raise error(409, "materials_changed", "Материалы уже перемещены. Обновите список")

        folder_id = body.folder_id
        if folder_id is not None:
            get_folder(conn, workspace_id, folder_id, subject_id=body.subject_id)
        if body.name is not None:
            folder_id = insert_folder(conn, workspace_id, body.subject_id, body.name)["id"]
        conn.execute(
            """
            UPDATE materials SET folder_id = %s, folder_choice_explicit = true
            WHERE workspace_id = %s AND subject_id = %s AND id = ANY(%s)
            """,
            (folder_id, workspace_id, body.subject_id, body.material_ids),
        )
        folder = get_folder(conn, workspace_id, folder_id) if folder_id is not None else None
        result = jsonable_encoder({"folder": folder, "material_ids": body.material_ids})
        conn.execute(
            "INSERT INTO folder_move_requests VALUES (%s, %s, %s, %s)",
            (workspace_id, body.request_id, Jsonb(payload), Jsonb(result)),
        )
        return result
