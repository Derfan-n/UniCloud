import hashlib
import hmac
import re
import secrets
from contextlib import contextmanager
from typing import Annotated
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, StringConstraints

from .errors import error, not_found
from .state import State, state_for


router = APIRouter(prefix="/api")
ACCOUNT_COOKIE = "mvp_account"
READER_COOKIE = "mvp_reader"
SESSION_SECONDS = 7 * 24 * 60 * 60
EMAIL_PATTERN = re.compile(r"[^\s@]+@[^\s@]+\.[^\s@]+")
Services = Annotated[State, Depends(state_for)]


class Credentials(BaseModel):
    email: Annotated[str, StringConstraints(strip_whitespace=True, max_length=254)]
    password: Annotated[str, StringConstraints(min_length=1, max_length=256)]


class FriendLink(BaseModel):
    token: Annotated[str, StringConstraints(min_length=1, max_length=200, pattern=r"^[A-Za-z0-9_-]+$")]
    name: Annotated[str, StringConstraints(strip_whitespace=True, max_length=160, pattern=r"^[^\x00-\x1f]*$")] = ""


def digest_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def cookie_hash(request: Request, name: str) -> str:
    return digest_token(request.cookies.get(name, ""))


def password_key(password: str, salt: bytes) -> bytes:
    return hashlib.scrypt(
        password.encode(), salt=salt, n=2**15, r=8, p=3, maxmem=64 * 1024 * 1024
    )


def start_session(
    conn, response: Response, state: State, account_id: UUID | None = None
) -> str:
    token = secrets.token_urlsafe(32)
    token_hash = digest_token(token)
    cookie = READER_COOKIE
    if account_id is None:
        conn.execute(
            "INSERT INTO reader_sessions VALUES (%s, now() + %s * interval '1 second')",
            (token_hash, SESSION_SECONDS),
        )
    else:
        cookie = ACCOUNT_COOKIE
        conn.execute(
            "INSERT INTO account_sessions VALUES (%s, %s, now() + %s * interval '1 second')",
            (token_hash, account_id, SESSION_SECONDS),
        )
    response.set_cookie(
        cookie,
        token,
        max_age=SESSION_SECONDS,
        path="/api",
        httponly=True,
        secure=state.settings.cookie_secure,
        samesite="lax",
    )
    return token_hash


def account_workspace(conn, request: Request):
    return conn.execute(
        """
        SELECT w.id, w.name, w.owner_id, a.email
        FROM account_sessions AS s JOIN workspaces AS w ON w.owner_id = s.account_id
        JOIN accounts AS a ON a.id = s.account_id
        WHERE s.token_hash = %s AND s.expires_at > now()
        """,
        (cookie_hash(request, ACCOUNT_COOKIE),),
    ).fetchone()


def shared_workspace(
    conn, request: Request, workspace_id: UUID, *,
    lock: bool = False, scope_folder_id: UUID | None = None,
):
    query = """
        SELECT w.id, w.name, l.folder_id
        FROM reader_sessions AS s
        JOIN reader_grants AS g ON g.reader_token_hash = s.token_hash
        JOIN share_links AS l ON l.id = g.share_link_id
        JOIN workspaces AS w ON w.id = l.workspace_id
        WHERE s.token_hash = %s AND s.expires_at > now()
          AND l.workspace_id = %s AND l.revoked_at IS NULL
    """
    args = [cookie_hash(request, READER_COOKIE), workspace_id]
    if scope_folder_id is not None:
        query += " AND (l.folder_id IS NULL OR l.folder_id = %s)"
        args.append(scope_folder_id)
    query += " ORDER BY l.id"
    if lock:
        query += " FOR SHARE OF l"
    grants = conn.execute(query, args).fetchall()
    if not grants:
        return None
    ids = {grant["folder_id"] for grant in grants}
    scope = (
        [scope_folder_id] if scope_folder_id is not None else
        None if None in ids else sorted(ids)
    )
    return {"id": grants[0]["id"], "name": grants[0]["name"], "folder_ids": scope}


def workspace_access(
    request: Request, state: Services, workspace_id: UUID,
    scope_folder_id: UUID | None = None,
):
    with state.users.connection() as conn:
        own = account_workspace(conn, request)
        if own and own["id"] == workspace_id:
            access = {"id": own["id"], "name": own["name"], "can_edit": True}
            if scope_folder_id is not None:
                access["folder_ids"] = [scope_folder_id]
        else:
            shared = shared_workspace(
                conn, request, workspace_id, scope_folder_id=scope_folder_id
            )
            if shared is None:
                raise not_found()
            access = {**shared, "can_edit": False}
    scope = access.get("folder_ids")
    if scope is not None:
        with state.documents.connection() as conn:
            active = conn.execute(
                "SELECT id FROM folders WHERE workspace_id = %s AND id = ANY(%s) ORDER BY id",
                (workspace_id, scope),
            ).fetchall()
        if not active:
            raise not_found()
        access["folder_ids"] = [row["id"] for row in active]
        if len(active) == 1:
            access["folder_id"] = active[0]["id"]
    return access


WorkspaceAccess = Annotated[dict, Depends(workspace_access)]


def owner_access(workspace: Annotated[dict, Depends(workspace_access)]) -> None:
    if not workspace["can_edit"]:
        raise error(403, "read_only", "Ссылка даёт доступ только для чтения")


def account_card(user_id: UUID, workspace_id: UUID, email: str) -> dict:
    return {"user_id": user_id, "workspace_id": workspace_id, "email": email}


@router.post("/auth/register", status_code=201)
def register(body: Credentials, request: Request, response: Response, state: Services):
    email = body.email.lower()
    if not EMAIL_PATTERN.fullmatch(email) or len(body.password) < 8:
        raise error(422, "invalid_credentials", "Укажите email и пароль от 8 символов")
    user_id, workspace_id = uuid4(), uuid4()
    salt = secrets.token_bytes(16)
    password_hash = salt.hex() + ":" + password_key(body.password, salt).hex()
    with state.users.connection() as conn:
        created = conn.execute(
            """
            INSERT INTO accounts (id, email, password_hash) VALUES (%s, %s, %s)
            ON CONFLICT (email) DO NOTHING RETURNING id
            """,
            (user_id, email, password_hash),
        ).fetchone()
        if created is None:
            raise error(409, "email_in_use", "Этот email уже зарегистрирован")
        conn.execute(
            "INSERT INTO workspaces (id, owner_id, name) VALUES (%s, %s, %s)",
            (workspace_id, user_id, "Учебная база"),
        )
        conn.execute(
            "DELETE FROM account_sessions WHERE token_hash = %s",
            (cookie_hash(request, ACCOUNT_COOKIE),),
        )
        start_session(conn, response, state, user_id)
    return account_card(user_id, workspace_id, email)


@router.post("/auth/login")
def login(body: Credentials, request: Request, response: Response, state: Services):
    with state.users.connection() as conn:
        account = conn.execute(
            """
            SELECT a.id, a.email, a.password_hash, w.id AS workspace_id
            FROM accounts AS a JOIN workspaces AS w ON w.owner_id = a.id
            WHERE a.email = %s
            """,
            (body.email.lower(),),
        ).fetchone()
        salt, expected = (
            account["password_hash"].split(":") if account else ("00" * 16, "00" * 64)
        )
        actual = password_key(body.password, bytes.fromhex(salt)).hex()
        if not hmac.compare_digest(actual, expected) or account is None:
            raise error(401, "invalid_credentials", "Неверный email или пароль")
        conn.execute(
            "DELETE FROM account_sessions WHERE token_hash = %s",
            (cookie_hash(request, ACCOUNT_COOKIE),),
        )
        start_session(conn, response, state, account["id"])
    return account_card(account["id"], account["workspace_id"], account["email"])


@router.post("/auth/logout", status_code=204)
def logout(request: Request, response: Response, state: Services):
    with state.users.connection() as conn:
        conn.execute(
            "DELETE FROM account_sessions WHERE token_hash = %s",
            (cookie_hash(request, ACCOUNT_COOKIE),),
        )
        conn.execute(
            "DELETE FROM reader_sessions WHERE token_hash = %s",
            (cookie_hash(request, READER_COOKIE),),
        )
    for cookie in (ACCOUNT_COOKIE, READER_COOKIE):
        response.delete_cookie(
            cookie,
            path="/api",
            httponly=True,
            secure=state.settings.cookie_secure,
            samesite="lax",
        )


@router.get("/me")
def me(request: Request, state: Services):
    with state.users.connection() as conn:
        workspace = account_workspace(conn, request)
    if workspace is None:
        raise error(401, "authentication_required", "Войдите в аккаунт")
    return account_card(workspace["owner_id"], workspace["id"], workspace["email"])


@router.get("/workspaces/{workspace_id}")
def get_workspace(workspace: Annotated[dict, Depends(workspace_access)]):
    return {key: value for key, value in workspace.items() if key != "folder_ids"}


def make_share_link(
    workspace_id: UUID, request: Request, state: Services, folder_id: UUID | None
):
    with state.users.connection() as conn:
        conn.execute(
            "SELECT id FROM workspaces WHERE id = %s FOR NO KEY UPDATE", (workspace_id,)
        )
        with live_share_folder(state, workspace_id, folder_id):
            share = conn.execute(
                """
                SELECT token FROM share_links
                WHERE workspace_id = %s AND folder_id IS NOT DISTINCT FROM %s
                  AND revoked_at IS NULL
                """,
                (workspace_id, folder_id),
            ).fetchone()
            if share is None:
                share = conn.execute(
                    "INSERT INTO share_links (id, workspace_id, token, folder_id) VALUES (%s, %s, %s, %s) "
                    "RETURNING token",
                    (uuid4(), workspace_id, secrets.token_urlsafe(32), folder_id),
                ).fetchone()
            # The folder cannot be removed between validation and link commit.
            conn.commit()
    public_url = state.settings.public_base_url or str(request.base_url)
    return {"url": f"{public_url.rstrip('/')}/share/{share['token']}"}


@contextmanager
def live_share_folder(state: State, workspace_id: UUID, folder_id: UUID | None):
    if folder_id is None:
        yield
        return
    with state.documents.connection() as conn:
        folder = conn.execute(
            "SELECT name FROM folders WHERE workspace_id = %s AND id = %s FOR KEY SHARE",
            (workspace_id, folder_id),
        ).fetchone()
        if folder is None:
            raise not_found()
        yield folder["name"]


def revoke_link(state: State, workspace_id: UUID, folder_id: UUID | None):
    with state.users.connection() as conn:
        conn.execute(
            "SELECT id FROM workspaces WHERE id = %s FOR NO KEY UPDATE", (workspace_id,)
        )
        conn.execute(
            """
            UPDATE share_links SET revoked_at = now()
            WHERE workspace_id = %s AND folder_id IS NOT DISTINCT FROM %s
              AND revoked_at IS NULL
            """,
            (workspace_id, folder_id),
        )


@router.post(
    "/workspaces/{workspace_id}/share-link", dependencies=[Depends(owner_access)]
)
def create_share_link(workspace_id: UUID, request: Request, state: Services):
    return make_share_link(workspace_id, request, state, None)


@router.delete(
    "/workspaces/{workspace_id}/share-link",
    status_code=204,
    dependencies=[Depends(owner_access)],
)
def revoke_share_link(workspace_id: UUID, state: Services):
    revoke_link(state, workspace_id, None)


@router.post(
    "/workspaces/{workspace_id}/folders/{folder_id}/share-link",
    dependencies=[Depends(owner_access)],
)
def create_folder_share_link(
    workspace_id: UUID, folder_id: UUID, request: Request, state: Services
):
    return make_share_link(workspace_id, request, state, folder_id)


@router.delete(
    "/workspaces/{workspace_id}/folders/{folder_id}/share-link",
    status_code=204,
    dependencies=[Depends(owner_access)],
)
def revoke_folder_share_link(workspace_id: UUID, folder_id: UUID, state: Services):
    revoke_link(state, workspace_id, folder_id)


@router.post("/share/{token}/accept")
def accept_share_link(
    token: str, request: Request, response: Response, state: Services
):
    with state.users.connection() as conn:
        share = conn.execute(
            "SELECT id, workspace_id, folder_id FROM share_links WHERE token = %s AND revoked_at IS NULL "
            "FOR SHARE",
            (token,),
        ).fetchone()
        if share is None:
            raise not_found()
        with live_share_folder(state, share["workspace_id"], share["folder_id"]):
            reader = cookie_hash(request, READER_COOKIE)
            reader_session = conn.execute(
                "SELECT 1 FROM reader_sessions WHERE token_hash = %s AND expires_at > now() "
                "FOR UPDATE",
                (reader,),
            ).fetchone()
            if reader_session is None:
                reader = start_session(conn, response, state)
            # Open the scope of this particular link, not a union with a link
            # previously opened in the same browser. Other workspaces stay signed in.
            conn.execute(
                """
                DELETE FROM reader_grants AS g USING share_links AS l
                WHERE g.share_link_id = l.id AND g.reader_token_hash = %s
                  AND l.workspace_id = %s AND l.id <> %s
                """,
                (reader, share["workspace_id"], share["id"]),
            )
            conn.execute(
                "INSERT INTO reader_grants VALUES (%s, %s) ON CONFLICT DO NOTHING",
                (reader, share["id"]),
            )
            conn.commit()
    return {
        "workspace_id": share["workspace_id"],
        **({"folder_id": share["folder_id"]} if share["folder_id"] is not None else {}),
    }


@router.get("/friend-links")
def friend_links(request: Request, state: Services):
    with state.users.connection() as conn:
        account = account_workspace(conn, request)
        if account is None:
            raise error(401, "authentication_required", "Войдите в аккаунт")
        rows = conn.execute(
            """
            SELECT l.id, l.token, l.folder_id, l.revoked_at, f.name
            FROM friend_links AS f JOIN share_links AS l ON l.id = f.share_link_id
            WHERE f.account_id = %s ORDER BY f.saved_at DESC, l.id
            """,
            (account["owner_id"],),
        ).fetchall()
    folder_ids = [row["folder_id"] for row in rows if row["folder_id"] and not row["revoked_at"]]
    folders = set()
    if folder_ids:
        with state.documents.connection() as conn:
            folders = {row["id"] for row in conn.execute(
                "SELECT id FROM folders WHERE id = ANY(%s)", (folder_ids,),
            )}
    return [{
        "id": row["id"], "name": row["name"],
        "path": (
            f"/share/{row['token']}"
            if not row["revoked_at"] and (row["folder_id"] is None or row["folder_id"] in folders)
            else None
        ),
    } for row in rows]


@router.post("/friend-links")
def save_friend_link(body: FriendLink, request: Request, state: Services):
    with state.users.connection() as conn:
        account = account_workspace(conn, request)
        if account is None:
            raise error(401, "authentication_required", "Войдите в аккаунт")
        share = conn.execute(
            """
            SELECT l.id, l.workspace_id, l.folder_id, w.name
            FROM share_links AS l JOIN workspaces AS w ON w.id = l.workspace_id
            WHERE l.token = %s AND l.revoked_at IS NULL FOR SHARE OF l
            """,
            (body.token,),
        ).fetchone()
        if share is None:
            raise error(404, "share_closed", "Ссылка недействительна или доступ закрыт")
        if share["workspace_id"] == account["id"]:
            raise error(422, "own_share_link", "Вставьте ссылку на базу или папку друга")
        with live_share_folder(state, share["workspace_id"], share["folder_id"]) as folder_name:
            row = conn.execute(
                """
                INSERT INTO friend_links (account_id, share_link_id, name) VALUES (%s, %s, %s)
                ON CONFLICT (account_id, share_link_id) DO UPDATE
                SET name = COALESCE(NULLIF(%s, ''), friend_links.name), saved_at = now()
                RETURNING name
                """,
                (account["owner_id"], share["id"], body.name or folder_name or share["name"], body.name),
            ).fetchone()
            conn.commit()
    return {"id": share["id"], "name": row["name"], "path": f"/share/{body.token}"}


@router.delete("/friend-links/{link_id}", status_code=204)
def remove_friend_link(link_id: UUID, request: Request, state: Services):
    with state.users.connection() as conn:
        account = account_workspace(conn, request)
        if account is None:
            raise error(401, "authentication_required", "Войдите в аккаунт")
        conn.execute(
            "DELETE FROM friend_links WHERE account_id = %s AND share_link_id = %s",
            (account["owner_id"], link_id),
        )
