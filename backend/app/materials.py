import logging
from typing import Annotated, Literal, TypedDict
from uuid import UUID, uuid4

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    Form,
    Query,
    Request,
    Response,
    UploadFile,
)
from fastapi import HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, StringConstraints

from .access import (
    Services,
    WorkspaceAccess,
    account_workspace,
    owner_access,
    shared_workspace,
    workspace_access,
)
from .errors import error, not_found
from .files import MIME_TYPES, download_name, file_key, file_writes, note_hash
from .folders import get_folder, serialize_creates
from .search import find_matches, request_indexing


logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/workspaces/{workspace_id}")
Name = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)
]
Author = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]
Note = Annotated[str, StringConstraints(max_length=1_000_000)]
TagID = Annotated[str, StringConstraints(min_length=1, max_length=32)]
FileType = Literal["pdf", "jpg", "png", "docx", "note"]
Readers = [Depends(workspace_access)]
Owners = [Depends(owner_access)]


class SubjectBody(BaseModel):
    name: Name


class TagBody(BaseModel):
    name: Annotated[
        str,
        StringConstraints(
            strip_whitespace=True,
            min_length=1,
            max_length=50,
            pattern=r"^[^\x00-\x1f]+$",
        ),
    ]


class MaterialPatch(TypedDict, total=False):
    expected_folder_id: UUID | None
    expected_subject_id: UUID
    title: Name
    author: Author | None
    subject_id: UUID
    tag_id: TagID | None
    folder_id: UUID | None


class ImportItem(BaseModel):
    material_id: UUID
    title: Name | None = None


class DeleteMaterialsBody(BaseModel):
    material_ids: Annotated[list[UUID], Field(min_length=1, max_length=100)]


class ImportBody(BaseModel):
    source_workspace_id: UUID
    subject_id: UUID | None = None
    items: Annotated[list[ImportItem], Field(min_length=1, max_length=100)] | None = None
    source_folder_id: UUID | None = None
    scope_folder_id: UUID | None = None


class MaterialCard(BaseModel):
    id: UUID
    title: str
    subject_id: UUID
    tag_id: str | None
    author: str | None
    note_text: str | None
    file_type: FileType
    status: Literal["pending", "ready", "failed"]
    open_url: str
    is_imported: bool
    folder_id: UUID | None = None


def open_url(row: dict) -> str:
    path = f"/api/workspaces/{row['workspace_id']}/materials/{row['id']}"
    return path if row["file_type"] == "note" else f"{path}/file"


def card(row: dict) -> MaterialCard:
    return MaterialCard(
        **row, open_url=open_url(row), is_imported=row["source_material_id"] is not None
    )


def get_material(
    conn,
    workspace_id: UUID,
    material_id: UUID,
    *,
    lock: Literal["share", "update"] | None = None,
    folder_ids: list[UUID] | None = None,
):
    suffix = {None: "", "share": " FOR SHARE", "update": " FOR NO KEY UPDATE"}[lock]
    query = "SELECT * FROM materials WHERE workspace_id = %s AND id = %s"
    args = [workspace_id, material_id]
    if folder_ids is not None:
        query += " AND folder_id = ANY(%s)"
        args.append(folder_ids)
    row = conn.execute(query + suffix, args).fetchone()
    if row is None:
        raise not_found()
    return row


def get_subject(conn, workspace_id: UUID, subject_id: UUID) -> dict:
    subject = conn.execute(
        "SELECT id, name FROM subjects WHERE workspace_id = %s AND id = %s",
        (workspace_id, subject_id),
    ).fetchone()
    if subject is None:
        raise not_found()
    return subject


def insert_subject(conn, workspace_id: UUID, name: str) -> dict:
    return conn.execute(
        "INSERT INTO subjects (id, workspace_id, name) VALUES (%s, %s, %s) RETURNING id, name",
        (uuid4(), workspace_id, name),
    ).fetchone()


def ensure_subject(conn, workspace_id: UUID, name: str) -> UUID:
    existing = conn.execute(
        """
        SELECT id FROM subjects
        WHERE workspace_id = %s AND lower(name COLLATE pg_c_utf8) = lower(%s COLLATE pg_c_utf8)
        ORDER BY (name = %s) DESC, id LIMIT 1
        """,
        (workspace_id, name, name),
    ).fetchone()
    return (existing or insert_subject(conn, workspace_id, name))["id"]


def verify_tag(conn, workspace_id: UUID, tag_id: str | None) -> None:
    if (
        tag_id is not None
        and conn.execute(
            "SELECT 1 FROM tags WHERE workspace_id = %s AND id = %s",
            (workspace_id, tag_id),
        ).fetchone()
        is None
    ):
        raise error(422, "invalid_tag", "Выберите тег из списка")


async def note_field_present(request: Request) -> bool:
    return "note_text" in await request.form()


def insert_material(
    conn,
    *,
    material_id,
    workspace_id,
    subject_id,
    tag_id,
    title,
    author,
    file_type,
    storage_key,
    note_text,
    content_hash,
    source_material_id=None,
    folder_id=None,
    original_filename=None,
    folder_choice_explicit=False,
):
    return conn.execute(
        """
        INSERT INTO materials (
            id, workspace_id, subject_id, tag_id, title, author, file_type, storage_key,
            note_text, content_hash, source_material_id, folder_id, original_filename,
            folder_choice_explicit
        ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        RETURNING *
        """,
        (
            material_id,
            workspace_id,
            subject_id,
            tag_id,
            title,
            author,
            file_type,
            storage_key,
            note_text,
            content_hash,
            source_material_id,
            folder_id,
            original_filename,
            folder_choice_explicit,
        ),
    ).fetchone()


@router.get("/subjects")
def list_subjects(workspace_id: UUID, state: Services, workspace: WorkspaceAccess):
    query = "SELECT id, name FROM subjects WHERE workspace_id = %s"
    args = [workspace_id]
    if (folder_ids := workspace.get("folder_ids")) is not None:
        query += """
            AND id IN (
                SELECT subject_id FROM folders WHERE workspace_id = %s AND id = ANY(%s)
            )
        """
        args.extend([workspace_id, folder_ids])
    with state.documents.connection() as conn:
        return conn.execute(query + " ORDER BY name, id", args).fetchall()


@router.post("/subjects", status_code=201, dependencies=Owners)
def create_subject(workspace_id: UUID, body: SubjectBody, state: Services):
    with state.documents.connection() as conn:
        serialize_creates(conn, workspace_id)
        return insert_subject(conn, workspace_id, body.name)


@router.get("/tags")
def list_tags(workspace_id: UUID, state: Services, workspace: WorkspaceAccess):
    query = "SELECT id, name FROM tags WHERE workspace_id = %s"
    args = [workspace_id]
    if (folder_ids := workspace.get("folder_ids")) is not None:
        query += """
            AND id IN (
                SELECT tag_id FROM materials WHERE workspace_id = %s AND folder_id = ANY(%s)
            )
        """
        args.extend([workspace_id, folder_ids])
    with state.documents.connection() as conn:
        return conn.execute(query + " ORDER BY id", args).fetchall()


def ensure_tag(conn, workspace_id: UUID, name: str):
    tag = conn.execute(
        """
        INSERT INTO tags (id, name, workspace_id) VALUES (%s, %s, %s)
        ON CONFLICT (workspace_id, lower(name COLLATE pg_c_utf8)) DO NOTHING
        RETURNING id, name
        """,
        (uuid4().hex, name, workspace_id),
    ).fetchone()
    if tag:
        return tag, True
    # A separate statement also sees a conflicting insert that committed while we waited.
    return conn.execute(
        """
        SELECT id, name FROM tags
        WHERE workspace_id = %s
          AND lower(name COLLATE pg_c_utf8) = lower(%s COLLATE pg_c_utf8)
        """,
        (workspace_id, name),
    ).fetchone(), False


@router.post(
    "/tags",
    status_code=201,
    dependencies=Owners,
    responses={200: {"description": "Существующий тег"}},
)
def create_tag(workspace_id: UUID, body: TagBody, response: Response, state: Services):
    with state.documents.connection() as conn:
        tag, created = ensure_tag(conn, workspace_id, body.name)
        response.status_code = 201 if created else 200
        return tag


@router.get("/materials")
def list_materials(
    workspace_id: UUID, state: Services, workspace: WorkspaceAccess,
    subject_id: UUID | None = None, folder_id: UUID | None = None,
):
    query = "SELECT * FROM materials WHERE workspace_id = %s"
    args = [workspace_id]
    if subject_id is not None:
        query += " AND subject_id = %s"
        args.append(subject_id)
    if folder_id is not None:
        query += " AND folder_id = %s"
        args.append(folder_id)
    if (folder_ids := workspace.get("folder_ids")) is not None:
        query += " AND folder_id = ANY(%s)"
        args.append(folder_ids)
    query += " ORDER BY created_at DESC, id"
    with state.documents.connection() as conn:
        return [card(row) for row in conn.execute(query, args)]


@router.post("/materials", status_code=201, dependencies=Owners)
def create_material(
    workspace_id: UUID,
    state: Services,
    background: BackgroundTasks,
    has_note: Annotated[bool, Depends(note_field_present)],
    title: Annotated[Name, Form()],
    subject_id: Annotated[UUID, Form()],
    tag_id: Annotated[TagID | None, Form()] = None,
    author: Annotated[Author | None, Form()] = None,
    file: Annotated[UploadFile | None, File()] = None,
    note_text: Annotated[Note | None, Form()] = None,
    folder_id: Annotated[UUID | None, Form()] = None,
    keep_unfiled: Annotated[bool, Form()] = False,
) -> MaterialCard:
    if (file is not None) == has_note:
        raise error(422, "material_content_required", "Укажите файл или текст заметки")
    if has_note and (note_text is None or not note_text.strip()):
        raise error(422, "empty_note", "Введите текст заметки")

    if keep_unfiled and folder_id is not None:
        raise error(422, "folder_choice_conflict", "Укажите только один вариант размещения")

    material_id = uuid4()
    with (
        file_writes(state.settings.storage_root) as writes,
        state.documents.connection() as conn,
        conn.transaction(),
    ):
        get_subject(conn, workspace_id, subject_id)
        verify_tag(conn, workspace_id, tag_id)

        if file is not None:
            file_type, key, digest = writes.upload(
                workspace_id, material_id, file.file, state.settings.max_upload_bytes
            )
        else:
            file_type, key, digest = "note", None, note_hash(note_text)

        serialize_creates(conn, workspace_id)
        if folder_id is not None:
            get_folder(conn, workspace_id, folder_id, subject_id=subject_id)
        filename = (
            (file.filename or "").replace("\\", "/").rsplit("/", 1)[-1].replace("\x00", "")[:255] or None
            if file else None
        )
        row = insert_material(
            conn,
            material_id=material_id,
            workspace_id=workspace_id,
            subject_id=subject_id,
            tag_id=tag_id,
            title=title,
            author=author or None,
            file_type=file_type,
            storage_key=key,
            note_text=note_text,
            content_hash=digest,
            folder_id=folder_id,
            original_filename=filename,
            folder_choice_explicit=keep_unfiled or folder_id is not None,
        )
    background.add_task(request_indexing, state, [row])
    return card(row)


@router.get("/materials/{material_id}")
def material_details(
    workspace_id: UUID, material_id: UUID, state: Services, workspace: WorkspaceAccess,
) -> MaterialCard:
    with state.documents.connection() as conn:
        return card(get_material(
            conn, workspace_id, material_id, folder_ids=workspace.get("folder_ids")
        ))


@router.patch("/materials/{material_id}", dependencies=Owners)
def patch_material(
    workspace_id: UUID,
    material_id: UUID,
    body: MaterialPatch,
    state: Services,
    background: BackgroundTasks,
) -> MaterialCard:
    if "author" in body:
        body["author"] = body["author"] or None

    with state.documents.connection() as conn:
        serialize_creates(conn, workspace_id)
        current = get_material(conn, workspace_id, material_id, lock="update")
        # A stale edit dialog must not undo a move made in another tab.
        if (body.pop("expected_folder_id", current["folder_id"]) != current["folder_id"]
                or body.pop("expected_subject_id", current["subject_id"]) != current["subject_id"]):
            raise error(409, "location_changed", "Материал уже перемещён. Откройте его заново.")
        if not body:
            return card(current)
        updated = current | body
        switched_subject = updated["subject_id"] != current["subject_id"]
        if switched_subject:
            get_subject(conn, workspace_id, updated["subject_id"])
            if "folder_id" not in body:
                updated["folder_id"] = None
                updated["folder_choice_explicit"] = False
        if "tag_id" in body:
            verify_tag(conn, workspace_id, updated["tag_id"])
        if "folder_id" in body:
            updated["folder_choice_explicit"] = True
            if updated["folder_id"] is not None:
                get_folder(conn, workspace_id, updated["folder_id"], subject_id=updated["subject_id"])
        changed_fields = {
            field for field in ("title", "author", "subject_id", "tag_id", "folder_id", "folder_choice_explicit")
            if current[field] != updated[field]
        }
        should_index = bool(changed_fields & {"title", "author", "subject_id", "tag_id"}) or (
            current["status"] == "failed" and bool(body.keys() - {"folder_id"})
        )
        if not changed_fields and not should_index:
            return card(current)
        row = conn.execute(
            """
            UPDATE materials
            SET title = %s, author = %s, subject_id = %s, tag_id = %s, folder_id = %s,
                folder_choice_explicit = %s,
                status = CASE WHEN %s THEN 'pending' ELSE status END,
                index_revision = index_revision + %s
            WHERE workspace_id = %s AND id = %s RETURNING *
            """,
            (
                updated["title"], updated["author"], updated["subject_id"], updated["tag_id"],
                updated["folder_id"], updated["folder_choice_explicit"], should_index,
                int(should_index), workspace_id, material_id,
            ),
        ).fetchone()
    if should_index:
        background.add_task(request_indexing, state, [row])
    return card(row)

def delete_material_rows(workspace_id: UUID, material_ids: list[UUID], state: Services) -> Response:
    ids = list(set(material_ids))
    with state.documents.connection() as conn:
        serialize_creates(conn, workspace_id)
        rows = conn.execute(
            "DELETE FROM materials WHERE workspace_id = %s AND id = ANY(%s) "
            "RETURNING id, storage_key, file_type",
            (workspace_id, ids),
        ).fetchall()
        if len(rows) != len(ids):
            raise not_found()
        conn.execute(
            "DELETE FROM assistant_conversations WHERE workspace_id = %s AND material_ids && %s",
            (workspace_id, ids),
        )

    # The committed row deletion revokes access and cascades to search jobs and
    # fragments. Only the original's own blob can be removed; imports have new keys.
    for row in rows:
        if row["storage_key"]:
            key = file_key(workspace_id, row["id"], row["file_type"])
            if row["storage_key"] == key:
                try:
                    (state.settings.storage_root / key).unlink(missing_ok=True)
                except OSError:
                    logger.warning("Could not remove deleted material file %s", row["id"])
    return Response(status_code=204)


@router.delete("/materials", status_code=204, dependencies=Owners)
def delete_materials(workspace_id: UUID, body: DeleteMaterialsBody, state: Services) -> Response:
    return delete_material_rows(workspace_id, body.material_ids, state)


@router.delete("/materials/{material_id}", status_code=204, dependencies=Owners)
def delete_material(workspace_id: UUID, material_id: UUID, state: Services) -> Response:
    return delete_material_rows(workspace_id, [material_id], state)


@router.get(
    "/materials/{material_id}/file", response_class=FileResponse
)
def read_file(
    workspace_id: UUID, material_id: UUID, state: Services, workspace: WorkspaceAccess,
):
    with state.documents.connection() as conn:
        row = get_material(
            conn, workspace_id, material_id, folder_ids=workspace.get("folder_ids")
        )
    if row["storage_key"] is None:
        raise not_found()
    path = state.settings.storage_root / row["storage_key"]
    if not path.is_file():
        raise not_found()
    file_type = row["file_type"]
    return FileResponse(
        path,
        media_type=MIME_TYPES[file_type],
        filename=download_name(row["title"], file_type),
        content_disposition_type="attachment" if file_type == "docx" else "inline",
        headers={"X-Content-Type-Options": "nosniff"},
    )


@router.get("/search")
def search_workspace(
    workspace_id: UUID,
    state: Services,
    workspace: Annotated[dict, Depends(workspace_access)],
    q: Annotated[str, Query(max_length=1000)] = "",
):
    query = q.replace("\x00", " ").strip()
    if not query:
        return {"items": [], "folders": []}
    scope = workspace.get("folder_ids")
    # Folder matches use current metadata rather than waiting on reindexing.
    # Match the work type and number independently of the remaining title words.
    import re

    from .organization import NUMBERED, normalize, numbered

    def qualifiers(value: str) -> set[str]:
        remainder = NUMBERED.sub(" ", normalize(value))
        return set(re.findall(r"\w+", remainder.casefold().replace("ё", "е")))

    work_keys = numbered(query).keys()
    search_error = None
    try:
        matches = find_matches(state, workspace_id, query, folder_ids=scope)
    except HTTPException as exc:
        if exc.status_code != 503:
            raise
        matches, search_error = [], exc

    with state.documents.connection() as conn:
        folders = conn.execute(
            """
            SELECT f.id, f.subject_id, f.name, s.name AS subject, count(m.id) AS material_count
            FROM folders f JOIN subjects s ON (s.workspace_id,s.id)=(f.workspace_id,f.subject_id)
            LEFT JOIN materials m ON (m.workspace_id,m.folder_id)=(f.workspace_id,f.id)
            WHERE f.workspace_id = %s AND (%s::uuid[] IS NULL OR f.id = ANY(%s))
              AND (%s OR strpos(lower(translate(f.name,'Ёё','Ее') COLLATE pg_c_utf8),
                                lower(translate(%s,'Ёё','Ее') COLLATE pg_c_utf8)) > 0)
            GROUP BY f.id, s.id ORDER BY (lower(f.name COLLATE pg_c_utf8) = lower(%s COLLATE pg_c_utf8)) DESC,
                                       lower(f.name COLLATE pg_c_utf8), f.id
            """,
            (workspace_id, scope, scope, bool(work_keys), query, query),
        ).fetchall()
        excluded_folders = []
        if work_keys:
            query_words = qualifiers(query)
            ranked_folders = []
            for folder in folders:
                folder_keys = numbered(folder["name"]).keys()
                if folder_keys and work_keys.isdisjoint(folder_keys):
                    excluded_folders.append(folder["id"])
                if folder_keys == work_keys and query_words <= qualifiers(folder["name"]):
                    ranked_folders.append(folder)
            folders = ranked_folders
        folders = folders[:30]
        if search_error and not folders:
            raise search_error
        rows = conn.execute(
            """
            SELECT m.id, m.workspace_id, m.title, m.file_type, m.subject_id, m.folder_id,
                   s.name AS subject, f.name AS folder_name
            FROM materials AS m JOIN subjects AS s
              ON s.workspace_id = m.workspace_id AND s.id = m.subject_id
            LEFT JOIN folders f ON f.workspace_id = m.workspace_id AND f.id = m.folder_id
            WHERE m.workspace_id = %s AND (%s::uuid[] IS NULL OR m.folder_id = ANY(%s))
              AND (m.folder_id IS NULL OR NOT (m.folder_id = ANY(%s::uuid[])))
              AND (m.id = ANY(%s::uuid[]) OR m.folder_id = ANY(%s::uuid[]))
            ORDER BY (m.id = ANY(%s::uuid[])) DESC, m.created_at DESC, m.id LIMIT 60
            """,
            (workspace_id, scope, scope, excluded_folders, [m.material_id for m in matches],
             [f["id"] for f in folders], [m.material_id for m in matches]),
        ).fetchall()
    materials = {row["id"]: row for row in rows}
    by_id = {match.material_id: match for match in matches}
    ranked = list(dict.fromkeys([*(m.material_id for m in matches), *materials]))
    items = []
    for material_id in ranked:
        row = materials.get(material_id)
        if row is None:
            continue
        match = by_id.get(material_id)
        is_pdf = row["file_type"] == "pdf"
        items.append({
            "material_id": material_id,
            "title": row["title"],
            "subject": row["subject"],
            "subject_id": row["subject_id"],
            "folder_id": row["folder_id"],
            "folder_name": row["folder_name"],
            "file_type": row["file_type"],
            "page": match.page if match and is_pdf else None,
            "snippet": match.snippet if match else None,
            "open_url": open_url(row),
            **({"pages": match.pages[:3]} if match and is_pdf and match.pages else {}),
        })
    return {"items": items, "folders": folders}


def find_duplicate(conn, workspace_id: UUID, source: dict):
    return conn.execute(
        """
        SELECT id FROM materials
        WHERE workspace_id = %s AND (
            source_material_id = %s OR (content_hash = %s AND (file_type = 'note') = %s)
        )
        ORDER BY (source_material_id IS DISTINCT FROM %s), created_at, id
        LIMIT 1
        """,
        (
            workspace_id,
            source["id"],
            source["content_hash"],
            source["file_type"] == "note",
            source["id"],
        ),
    ).fetchone()


def import_folder_target(conn, workspace_id: UUID, subject_id: UUID, source_folder: dict,
                         shared_folder_ids: set[UUID]):
    from .folders import insert_folder

    existing = conn.execute(
        """
        SELECT id FROM folders
        WHERE workspace_id = %s AND subject_id = %s
          AND lower(name COLLATE pg_c_utf8) = lower(%s COLLATE pg_c_utf8)
        """,
        (workspace_id, subject_id, source_folder["name"]),
    ).fetchone()
    if not existing:
        return insert_folder(conn, workspace_id, subject_id, source_folder["name"])["id"]
    if existing["id"] not in shared_folder_ids:
        return existing["id"]

    # A name match must not publish the import to an existing folder link.
    # Reuse an alternative only for this source and only while unshared.
    alternative = conn.execute(
        """
        SELECT id FROM folders
        WHERE workspace_id = %s AND subject_id = %s AND import_source_folder_id = %s
          AND NOT (id = ANY(%s::uuid[]))
        ORDER BY id LIMIT 1
        """,
        (workspace_id, subject_id, source_folder["id"], list(shared_folder_ids)),
    ).fetchone()
    if alternative:
        return alternative["id"]

    number = 1
    while True:
        suffix = " (копия)" if number == 1 else f" (копия {number})"
        name = source_folder["name"][:200 - len(suffix)].rstrip() + suffix
        created = conn.execute(
            """
            INSERT INTO folders (id, workspace_id, subject_id, name, import_source_folder_id)
            VALUES (%s, %s, %s, %s, %s)
            ON CONFLICT DO NOTHING RETURNING id
            """,
            (uuid4(), workspace_id, subject_id, name, source_folder["id"]),
        ).fetchone()
        if created:
            return created["id"]
        number += 1


@router.post("/imports")
def import_materials(
    workspace_id: UUID,
    body: ImportBody,
    request: Request,
    state: Services,
    background: BackgroundTasks,
):
    from .folders import get_folder

    imported = []
    results = []
    with state.users.connection() as users:
        own = account_workspace(users, request)
        if own is None:
            if shared_workspace(users, request, workspace_id):
                raise error(403, "read_only", "Ссылка даёт доступ только для чтения")
            raise error(401, "authentication_required", "Войдите в аккаунт для импорта")
        if own["id"] != workspace_id:
            if shared_workspace(users, request, workspace_id):
                raise error(403, "read_only", "Ссылка даёт доступ только для чтения")
            raise not_found()
        if (body.source_folder_id is None) == (body.items is None):
            raise error(422, "invalid_import_selection", "Выберите папку или материалы")
        if body.source_workspace_id == workspace_id:
            raise error(422, "invalid_import_source", "Выберите другую библиотеку")
        if (
            body.scope_folder_id is not None and body.source_folder_id is not None
            and body.scope_folder_id != body.source_folder_id
        ):
            raise not_found()
        # Link creation/revocation holds FOR NO KEY UPDATE on this same row.
        # Keep the destination's folder visibility stable until the copies commit.
        users.execute("SELECT id FROM workspaces WHERE id = %s FOR SHARE", (workspace_id,))
        shared_folder_ids = {
            row["folder_id"] for row in users.execute(
                "SELECT folder_id FROM share_links WHERE workspace_id = %s "
                "AND folder_id IS NOT NULL AND revoked_at IS NULL", (workspace_id,)
            )
        }
        # The grant lock orders revocation with the commit of independent copies.
        granted = shared_workspace(
            users, request, body.source_workspace_id, lock=True,
            scope_folder_id=body.scope_folder_id,
        )
        if granted is None:
            raise not_found()
        folder_ids = granted["folder_ids"]

        with (
            file_writes(state.settings.storage_root) as writes,
            state.documents.connection() as docs,
            docs.transaction(),
        ):
            # A consistent lock order also covers concurrent A-to-B and B-to-A imports.
            for workspace in sorted({workspace_id, body.source_workspace_id}):
                serialize_creates(docs, workspace)

            if body.subject_id is not None:
                get_subject(docs, workspace_id, body.subject_id)

            if body.source_folder_id is not None:
                if folder_ids is not None and body.source_folder_id not in folder_ids:
                    raise not_found()
                get_folder(docs, body.source_workspace_id, body.source_folder_id)
                sources = [
                    (source, None)
                    for source in docs.execute(
                        """
                        SELECT * FROM materials WHERE workspace_id = %s AND folder_id = %s
                        ORDER BY created_at, id FOR SHARE
                        """,
                        (body.source_workspace_id, body.source_folder_id),
                    ).fetchall()
                ]
            else:
                sources = [
                    (get_material(
                        docs, body.source_workspace_id, item.material_id,
                        lock="share", folder_ids=folder_ids,
                    ), item.title)
                    for item in body.items
                ]

            for source, title in sources:
                duplicate = find_duplicate(docs, workspace_id, source)
                if duplicate:
                    results.append(
                        {
                            "source_material_id": source["id"],
                            "material_id": duplicate["id"],
                            "status": "already_exists",
                        }
                    )
                    continue

                subject_id = body.subject_id
                if subject_id is None:
                    source_subject = get_subject(
                        docs, body.source_workspace_id, source["subject_id"]
                    )
                    subject_id = ensure_subject(
                        docs, workspace_id, source_subject["name"]
                    )
                target_folder = None
                if source["folder_id"] is not None:
                    source_folder = get_folder(
                        docs, body.source_workspace_id, source["folder_id"],
                        subject_id=source["subject_id"],
                    )
                    # Create only after the duplicate check, inside the copy transaction.
                    target_folder = import_folder_target(
                        docs, workspace_id, subject_id, source_folder, shared_folder_ids
                    )

                tag_id = None
                if source["tag_id"] is not None:
                    source_tag = docs.execute(
                        "SELECT name FROM tags WHERE workspace_id = %s AND id = %s",
                        (body.source_workspace_id, source["tag_id"]),
                    ).fetchone()
                    if source_tag is None:
                        raise not_found()
                    local_tag, _ = ensure_tag(docs, workspace_id, source_tag["name"])
                    tag_id = local_tag["id"]

                material_id, key = uuid4(), None
                if source["storage_key"] is not None:
                    try:
                        key = writes.copy(
                            workspace_id,
                            material_id,
                            source["storage_key"],
                            source["file_type"],
                        )
                    except FileNotFoundError as exc:
                        raise not_found() from exc
                row = insert_material(
                    docs,
                    material_id=material_id,
                    workspace_id=workspace_id,
                    subject_id=subject_id,
                    tag_id=tag_id,
                    title=title or source["title"],
                    author=source["author"],
                    file_type=source["file_type"],
                    storage_key=key,
                    note_text=source["note_text"],
                    content_hash=source["content_hash"],
                    source_material_id=source["id"],
                    folder_id=target_folder,
                    original_filename=source["original_filename"],
                    folder_choice_explicit=target_folder is not None,
                )
                imported.append(row)
                results.append(
                    {
                        "source_material_id": source["id"],
                        "material_id": material_id,
                        "status": "imported",
                    }
                )
    if imported:
        background.add_task(request_indexing, state, imported)
    return {"items": results}
