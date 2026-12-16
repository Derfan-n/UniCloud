import hashlib
import hmac
import re
import secrets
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
        SELECT w.id, w.name, w.owner_id
        FROM account_sessions AS s JOIN workspaces AS w ON w.owner_id = s.account_id
        WHERE s.token_hash = %s AND s.expires_at > now()
        """,
        (cookie_hash(request, ACCOUNT_COOKIE),),
    ).fetchone()


def shared_workspace(conn, request: Request, workspace_id: UUID, *, lock: bool = False):
    query = """
        SELECT w.id, w.name
        FROM reader_sessions AS s
        JOIN reader_grants AS g ON g.reader_token_hash = s.token_hash
        JOIN share_links AS l ON l.id = g.share_link_id
        JOIN workspaces AS w ON w.id = l.workspace_id
        WHERE s.token_hash = %s AND s.expires_at > now()
          AND l.workspace_id = %s AND l.revoked_at IS NULL
    """
    if lock:
        query += " FOR SHARE OF l, s"
    return conn.execute(
        query, (cookie_hash(request, READER_COOKIE), workspace_id)
    ).fetchone()


def workspace_access(request: Request, state: Services, workspace_id: UUID):
    with state.users.connection() as conn:
        own = account_workspace(conn, request)
        if own and own["id"] == workspace_id:
            return {"id": own["id"], "name": own["name"], "can_edit": True}
        shared = shared_workspace(conn, request, workspace_id)
        if shared:
            return {**shared, "can_edit": False}
    raise not_found()


def owner_access(workspace: Annotated[dict, Depends(workspace_access)]) -> None:
    if not workspace["can_edit"]:
        raise error(403, "read_only", "Ссылка даёт доступ только для чтения")


def account_card(user_id: UUID, workspace_id: UUID) -> dict:
    return {"user_id": user_id, "workspace_id": workspace_id}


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
    return account_card(user_id, workspace_id)


@router.post("/auth/login")
def login(body: Credentials, request: Request, response: Response, state: Services):
    with state.users.connection() as conn:
        account = conn.execute(
            """
            SELECT a.id, a.password_hash, w.id AS workspace_id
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
    return account_card(account["id"], account["workspace_id"])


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
    return account_card(workspace["owner_id"], workspace["id"])


@router.get("/workspaces/{workspace_id}")
def get_workspace(workspace: Annotated[dict, Depends(workspace_access)]):
    return workspace


@router.post(
    "/workspaces/{workspace_id}/share-link", dependencies=[Depends(owner_access)]
)
def create_share_link(workspace_id: UUID, request: Request, state: Services):
    with state.users.connection() as conn:
        conn.execute(
            "SELECT id FROM workspaces WHERE id = %s FOR NO KEY UPDATE", (workspace_id,)
        )
        share = conn.execute(
            "SELECT token FROM share_links WHERE workspace_id = %s AND revoked_at IS NULL",
            (workspace_id,),
        ).fetchone()
        if share is None:
            share = conn.execute(
                "INSERT INTO share_links (id, workspace_id, token) VALUES (%s, %s, %s) "
                "RETURNING token",
                (uuid4(), workspace_id, secrets.token_urlsafe(32)),
            ).fetchone()
    public_url = state.settings.public_base_url or str(request.base_url)
    return {"url": f"{public_url.rstrip('/')}/share/{share['token']}"}


@router.delete(
    "/workspaces/{workspace_id}/share-link",
    status_code=204,
    dependencies=[Depends(owner_access)],
)
def revoke_share_link(workspace_id: UUID, state: Services):
    with state.users.connection() as conn:
        conn.execute(
            "SELECT id FROM workspaces WHERE id = %s FOR NO KEY UPDATE", (workspace_id,)
        )
        conn.execute(
            "UPDATE share_links SET revoked_at = now() WHERE workspace_id = %s AND revoked_at IS NULL",
            (workspace_id,),
        )


@router.post("/share/{token}/accept")
def accept_share_link(
    token: str, request: Request, response: Response, state: Services
):
    with state.users.connection() as conn:
        share = conn.execute(
            "SELECT id, workspace_id FROM share_links WHERE token = %s AND revoked_at IS NULL "
            "FOR SHARE",
            (token,),
        ).fetchone()
        if share is None:
            raise not_found()
        reader = cookie_hash(request, READER_COOKIE)
        reader_session = conn.execute(
            "SELECT 1 FROM reader_sessions WHERE token_hash = %s AND expires_at > now() "
            "FOR KEY SHARE",
            (reader,),
        ).fetchone()
        if reader_session is None:
            reader = start_session(conn, response, state)
        conn.execute(
            "INSERT INTO reader_grants VALUES (%s, %s) ON CONFLICT DO NOTHING",
            (reader, share["id"]),
        )
    return {"workspace_id": share["workspace_id"]}
