"""Loopback OAuth for ChatGPT plan usage. Credentials stay on this installation."""

import base64
import hashlib
import json
import secrets
import time
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import RLock
from urllib.parse import urlencode, urlsplit
from uuid import UUID, uuid4

import httpx
import jwt
from fastapi import APIRouter, Depends, Request
from fastapi.responses import RedirectResponse

from .access import ACCOUNT_COOKIE, Services, account_workspace, cookie_hash, owner_access
from .errors import error

ISSUER = "https://auth.openai.com"
RESOURCE = "https://api.openai.com/v1"
PLAN_SCOPE = "chatgpt.tokens.use.direct"
DYNAMIC_CLIENT = "dynamic_agent_client"
LOCK = RLock()
PENDING = {}
JWKS = jwt.PyJWKClient(ISSUER + "/.well-known/jwks.json", timeout=8)
router = APIRouter(prefix="/api")
owner_router = APIRouter(prefix="/workspaces/{workspace_id}/assistant/chatgpt",
                         dependencies=[Depends(owner_access)])


def local_origin(state):
    url = urlsplit(state.settings.public_base_url or "")
    if (url.scheme != "http" or url.hostname != "127.0.0.1" or not url.port
            or url.username or url.password or url.path not in ("", "/")
            or url.query or url.fragment):
        raise error(400, "chatgpt_loopback_required", "Откройте локальную версию UniCloud на Mac.")
    return f"http://127.0.0.1:{url.port}"


def storage(state):
    folder = Path(state.settings.storage_root) / ".chatgpt"
    folder.mkdir(mode=0o700, exist_ok=True)
    return folder


def read_record(path):
    try:
        return json.loads(path.read_text())
    except FileNotFoundError:
        return {}


def write_record(path, value):
    with NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as out:
        temporary = Path(out.name)
        try:
            json.dump(value, out)
            out.flush()
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)


def profile_path(state, workspace_id):
    return storage(state) / f"{workspace_id}.json"


def exchange(fields):
    with httpx.Client(timeout=20, trust_env=False) as client:
        response = client.post(ISSUER + "/api/accounts/oauth/token", data=fields)
        response.raise_for_status()
        return response.json()


def credentials(data, previous=None):
    if data.get("token_type", "").lower() != "bearer" or not data.get("access_token"):
        raise ValueError("Missing bearer credential")
    previous = previous or {}
    return {
        "access_token": data["access_token"],
        "refresh_token": data.get("refresh_token") or previous.get("refresh_token"),
        "scopes": data["scope"].split() if "scope" in data else previous.get("scopes", []),
        "expires_at": time.time() + float(data["expires_in"]),
    }


def plan_token(state, workspace_id):
    local_origin(state)
    with LOCK:
        path = profile_path(state, workspace_id)
        profile = read_record(path)
        if PLAN_SCOPE not in profile.get("scopes", []):
            raise error(400, "chatgpt_disconnected", "Войдите через ChatGPT и разрешите использование тарифа.")
        try:
            if profile["expires_at"] <= time.time() + 60:
                if not profile.get("refresh_token"):
                    raise ValueError("Missing refresh credential")
                updated = exchange({
                    "grant_type": "refresh_token", "client_id": profile["client_id"],
                    "refresh_token": profile["refresh_token"], "resource": RESOURCE,
                })
                profile.update(credentials(updated, profile))
                write_record(path, profile)
            if PLAN_SCOPE not in profile["scopes"]:
                raise ValueError("Plan permission removed")
            return profile["access_token"]
        except (httpx.HTTPError, ValueError, KeyError) as exc:
            raise error(400, "chatgpt_expired", "Не удалось обновить подключение. Войдите через ChatGPT ещё раз.") from exc


@owner_router.post("/start")
def start(workspace_id: UUID, request: Request, state: Services):
    origin = local_origin(state)
    if str(request.base_url).rstrip("/") != origin:
        raise error(400, "chatgpt_loopback_required", "Откройте сайт по адресу " + origin)
    session = cookie_hash(request, ACCOUNT_COOKIE)
    verifier = secrets.token_urlsafe(64)
    nonce = secrets.token_urlsafe(32)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    key = secrets.token_urlsafe(32)
    redirect = origin + "/api/auth/callback"
    with LOCK:
        host_path = storage(state) / "host.json"
        host = read_record(host_path)
        if not host:
            host = {"id": f"urn:uuid:{uuid4()}"}
            write_record(host_path, host)
        profile = read_record(profile_path(state, workspace_id))
        client_id = profile.get("client_id", DYNAMIC_CLIENT)
        for token, attempt in list(PENDING.items()):
            if attempt["until"] < time.monotonic() or attempt["session"] == session:
                del PENDING[token]
        PENDING[key] = dict(workspace=workspace_id, session=session, nonce=nonce, verifier=verifier,
                            redirect=redirect, client=client_id, sub=profile.get("subject"),
                            until=time.monotonic() + 600)
    params = dict(client_id=client_id, ext_agent_host_id=host["id"], response_type="code",
                  redirect_uri=redirect, scope=f"openid profile email offline_access resource.invoke {PLAN_SCOPE}",
                  resource=RESOURCE, state=key, nonce=nonce, code_challenge_method="S256",
                  code_challenge=challenge)
    if client_id == DYNAMIC_CLIENT:
        params["agent_name_hint"] = "UniCloud"
    return {"url": ISSUER + "/api/accounts/authorize?" + urlencode(params)}


@router.get("/auth/callback")
def callback(request: Request, state: Services):
    query = request.query_params
    with LOCK:
        pending = PENDING.get(query.get("state"))
        if (not pending or pending["session"] != cookie_hash(request, ACCOUNT_COOKIE)
                or pending["until"] < time.monotonic()):
            return RedirectResponse("/?chatgpt=expired", headers={"Referrer-Policy": "no-referrer"})
        del PENDING[query["state"]]
        with state.users.connection() as conn:
            workspace = account_workspace(conn, request)
        if not workspace or workspace["id"] != pending["workspace"]:
            return RedirectResponse("/?chatgpt=expired", headers={"Referrer-Policy": "no-referrer"})
        outcome = "error"
        if query.get("error"):
            outcome = "denied"
        elif query.get("code"):
            try:
                issued = query.get("client_id")
                if pending["client"] != DYNAMIC_CLIENT:
                    if issued and issued != pending["client"]:
                        raise ValueError("Changed client")
                    issued = pending["client"]
                if not issued or issued == DYNAMIC_CLIENT:
                    raise ValueError("Missing client registration")
                result = exchange({"grant_type": "authorization_code", "client_id": issued,
                                   "code": query["code"], "code_verifier": pending["verifier"],
                                   "redirect_uri": pending["redirect"], "resource": RESOURCE})
                token = result["id_token"]
                identity = jwt.decode(token, JWKS.get_signing_key_from_jwt(token).key,
                                      algorithms=["RS256"], audience=issued, issuer=ISSUER,
                                      options={"require": ["exp", "sub", "nonce"]})
                if identity["nonce"] != pending["nonce"] or pending["sub"] not in (None, identity["sub"]):
                    raise ValueError("Identity mismatch")
                profile = credentials(result)
                if PLAN_SCOPE in profile["scopes"]:
                    write_record(profile_path(state, pending["workspace"]), {
                        **profile, "client_id": issued, "subject": identity["sub"],
                        "email": identity.get("email", ""),
                    })
                    outcome = "connected"
                else:
                    outcome = "denied"
            except (httpx.HTTPError, jwt.PyJWTError, ValueError, TypeError, KeyError):
                pass
    return RedirectResponse("/?chatgpt=" + outcome, headers={"Referrer-Policy": "no-referrer"})


@owner_router.get("")
def status(workspace_id: UUID, state: Services):
    profile = read_record(profile_path(state, workspace_id))
    return {"connected": PLAN_SCOPE in profile.get("scopes", []), "email": profile.get("email", "")}


@owner_router.delete("")
def disconnect(workspace_id: UUID, state: Services):
    with LOCK:
        path = profile_path(state, workspace_id)
        profile = read_record(path)
        revoked = False
        if profile.get("refresh_token"):
            try:
                with httpx.Client(timeout=8, trust_env=False) as client:
                    result = client.post(ISSUER + "/api/accounts/oauth/revoke",
                                         data={"token": profile["refresh_token"],
                                               "token_type_hint": "refresh_token",
                                               "client_id": profile["client_id"]})
                    revoked = result.status_code == 200
            except httpx.RequestError:
                pass
        path.unlink(missing_ok=True)
        for token, attempt in list(PENDING.items()):
            if attempt["workspace"] == workspace_id:
                del PENDING[token]
    return {"revoked": revoked}


@owner_router.get("/models")
def models(workspace_id: UUID, state: Services):
    token = plan_token(state, workspace_id)
    try:
        with httpx.Client(timeout=15, trust_env=False) as client:
            response = client.get(RESOURCE + "/models", headers={"Authorization": "Bearer " + token})
            response.raise_for_status()
            return [{"id": item["slug"], "name": item["display_name"]}
                    for item in response.json()["models"] if item.get("visibility") == "list"]
    except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
        raise error(502, "chatgpt_models", "Не удалось получить модели ChatGPT. Проверьте подключение.") from exc


router.include_router(owner_router)


def complete(workspace_id, state, model, instructions, messages):
    token = plan_token(state, workspace_id)
    try:
        with httpx.Client(timeout=httpx.Timeout(90, connect=15), trust_env=False) as client:
            with client.stream("POST", RESOURCE + "/responses",
                               headers={"Authorization": "Bearer " + token},
                               json={"model": model, "instructions": instructions, "input": messages,
                                     "stream": True, "store": False}) as response:
                if response.status_code == 429:
                    raise error(429, "chatgpt_limit", "Лимит ChatGPT исчерпан. Проверьте лимиты тарифа.")
                response.raise_for_status()
                for line in response.iter_lines():
                    if line.startswith("data: ") and line != "data: [DONE]":
                        event = json.loads(line[6:])
                        if event.get("type") == "response.completed":
                            return "".join(part["text"] for item in event["response"]["output"]
                                           if item.get("type") == "message" for part in item["content"]
                                           if part.get("type") == "output_text")
                        if event.get("type") in {"response.failed", "response.incomplete", "error"}:
                            break
    except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
        raise error(502, "chatgpt_response", "ChatGPT не ответил. Проверьте подключение и модель.") from exc
    raise error(502, "chatgpt_response", "ChatGPT не завершил ответ. Повторите запрос.")
