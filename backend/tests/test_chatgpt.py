import json
from urllib.parse import parse_qs, urlsplit

import jwt

from app import chatgpt
from test_api import create, register, subject


def test_loopback_oauth_and_assistant_without_api_key(scenario, monkeypatch):
    client = scenario.owner
    _, base = register(client)
    sid = subject(client, base)
    folder = client.post(base + "/folders", json={"subject_id": sid, "name": "ЛР4"}).json()["id"]
    note = create(client, base, sid, note="Материалы к защите")
    client.patch(base + "/materials/" + note["id"], json={"folder_id": folder}).raise_for_status()
    connection = base + "/assistant/chatgpt"
    monkeypatch.setattr(chatgpt, "local_origin", lambda _: "http://testserver")
    monkeypatch.setattr(chatgpt.JWKS, "get_signing_key_from_jwt", lambda _: type("Jwk", (), {"key": "stub"})())

    def start():
        response = client.post(connection + "/start").raise_for_status()
        url = urlsplit(response.json()["url"])
        assert url.netloc == "auth.openai.com"
        params = {name: values[0] for name, values in parse_qs(url.query).items()}
        assert params["code_challenge_method"] == "S256"
        assert chatgpt.PLAN_SCOPE in params["scope"].split()
        return params

    attempt = start()
    called = []

    def exchange(fields):
        called.append(fields)
        assert chatgpt.RESOURCE == fields["resource"]
        assert attempt["redirect_uri"] == fields["redirect_uri"]
        return {"token_type": "Bearer", "id_token": "fixture",
                "access_token": "fixture-token", "expires_in": 600,
                "scope": chatgpt.PLAN_SCOPE}

    def verify(token, key, *, algorithms, audience, issuer, options):
        assert audience == "oaiapp_fixture" and issuer == chatgpt.ISSUER
        assert algorithms == ["RS256"] and token == "fixture"
        return {"sub": "fixture-subject", "nonce": attempt["nonce"], "email": "guest@example.test"}

    monkeypatch.setattr(chatgpt, "exchange", exchange)
    monkeypatch.setattr(jwt, "decode", verify)
    callback = "/api/auth/callback"
    query = {"state": attempt["state"], "code": "test-code", "client_id": "oaiapp_fixture"}
    # A callback in another browser may neither exchange the code nor consume state.
    other = scenario.browser()
    assert other.get(callback, params=query, follow_redirects=False).headers["location"] == "/?chatgpt=expired"
    assert not called
    result = client.get(callback, params=query, follow_redirects=False)
    assert result.headers["location"] == "/?chatgpt=connected"
    assert len(called) == 1
    assert client.get(callback, params=query, follow_redirects=False).headers["location"] == "/?chatgpt=expired"
    assert client.get(connection).json() == {"connected": True, "email": "guest@example.test"}
    assert "fixture-token" not in client.get(connection).text

    def complete(workspace, state, model, instructions, messages):
        assert chatgpt.plan_token(state, workspace) == "fixture-token"
        assert model == "gpt-6-test" and messages[-1]["content"] == "Объясни тему"
        return '{"reply":"Проверка прошла","sources":[]}'

    monkeypatch.setattr(chatgpt, "complete", complete)
    reply = client.post(base + f"/folders/{folder}/assistant", json={
        "message": "Объясни тему", "model": "gpt-6-test", "provider": "chatgpt",
    }).raise_for_status()
    assert reply.json()["reply"] == "Проверка прошла"
    client.delete(connection).raise_for_status()
    assert client.get(connection).json()["connected"] is False


def test_empty_folder_cannot_send_messages_even_after_last_material_is_removed(scenario, monkeypatch):
    owner = scenario.owner
    _, base = register(owner)
    sid = subject(owner, base)
    folder = owner.post(base + "/folders", json={"subject_id": sid, "name": "ЛР4"}).json()["id"]
    note = create(owner, base, sid, note="Краткая теория")
    path = base + "/materials/" + note["id"]
    owner.patch(path, json={"folder_id": folder}).raise_for_status()
    endpoint = base + "/assistant"
    query = {"folder_id": folder}
    assert owner.get(endpoint, params=query).json()["materials"] == 1
    owner.delete(path).raise_for_status()

    def unexpected_request(*args):
        raise AssertionError("Empty folder reached the provider")

    monkeypatch.setattr(chatgpt, "complete", unexpected_request)
    body = {"message": "Объясни тему", "model": "gpt-6-test", "provider": "chatgpt"}
    for url in (endpoint + "?folder_id=" + folder, base + f"/folders/{folder}/assistant"):
        response = owner.post(url, json=body)
        assert response.status_code == 409
        assert response.json()["error"]["code"] == "ai_folder_empty"
    assert owner.get(endpoint, params=query).json()["turns"] == []


def test_source_is_required_and_file_history_is_separate_from_folder(scenario, monkeypatch):
    owner = scenario.owner
    _, base = register(owner)
    assert owner.get("/api/me").json()["email"].endswith("@example.test")
    sid = subject(owner, base)
    folder = owner.post(base + "/folders", json={"subject_id": sid, "name": "ЛР4"}).json()["id"]
    inside = create(owner, base, sid, note="Первый материал")
    sibling = create(owner, base, sid, note="Другой материал")
    for row in (inside, sibling):
        owner.patch(base + "/materials/" + row["id"], json={"folder_id": folder}).raise_for_status()
    other = scenario.browser()
    _, foreign = register(other)
    foreign_sid = subject(other, foreign)
    outside = create(other, foreign, foreign_sid, note="Закрытый материал")
    contexts = []

    def complete(workspace, state, model, instructions, messages):
        contexts.append(messages)
        return '{"reply":"Тестовый ответ","sources":["S1"]}'

    monkeypatch.setattr(chatgpt, "complete", complete)
    endpoint = base + "/assistant"
    body = {"message": "Объясни тему", "model": "gpt-6-test", "provider": "chatgpt"}
    assert owner.get(endpoint).json()["error"]["code"] == "ai_source_required"
    assert owner.delete(endpoint).status_code == 422
    assert owner.post(endpoint, json=body).status_code == 422
    assert contexts == []
    selected = owner.post(endpoint, params={"material_id": inside["id"]}, json=body).raise_for_status().json()
    assert [row["material_id"] for row in selected["sources"]] == [inside["id"]]
    prompt = contexts[-1][0]["content"]
    assert "Первый материал" in prompt and "Другой материал" not in prompt
    assert owner.get(endpoint, params={"material_id": outside["id"]}).status_code == 404
    assert owner.post(endpoint, params={"material_id": outside["id"]}, json=body).status_code == 404
    assert owner.get(endpoint, params={"material_id": inside["id"], "folder_id": folder}).status_code == 422
    assert owner.get(endpoint, params={"folder_id": folder}).json()["turns"] == []
    owner.post(endpoint, params={"folder_id": folder}, json=body).raise_for_status()
    owner.delete(endpoint, params={"material_id": inside["id"]}).raise_for_status()
    assert len(owner.get(endpoint, params={"folder_id": folder}).json()["turns"]) == 2
    assert [row["source"] for row in owner.get(endpoint + "/history").json()] == [
        {"kind": "folder", "id": folder},
    ]


def test_selected_materials_share_context_and_are_deleted_atomically(scenario, monkeypatch):
    owner = scenario.owner
    _, base = register(owner)
    first = create(owner, base, subject(owner, base), title="Сигналы", note="Ряд Фурье")
    second_subject = subject(owner, base, "Математика")
    second = create(owner, base, second_subject, title="Предел", note="Предел последовательности")
    untouched = create(owner, base, second_subject, title="Другое", note="Случайная величина")
    other = scenario.browser()
    _, foreign = register(other)
    outside = create(other, foreign, subject(other, foreign), note="Чужая заметка")

    def complete(workspace, state, model, instructions, messages):
        context = json.loads(messages[0]["content"].split("\n", 1)[1])
        assert {item["title"] for item in context["inventory"]} == {"Сигналы", "Предел"}
        assert {item["content"] for item in context["sources"]} == {
            "Ряд Фурье", "Предел последовательности",
        }
        return '{"reply":"Общий ответ","sources":["S1","S2"]}'

    monkeypatch.setattr(chatgpt, "complete", complete)
    endpoint = base + "/assistant"
    ids = [first["id"], second["id"]]
    query = {"material_ids": ids}
    assert owner.get(endpoint, params=query).raise_for_status().json()["materials"] == 2
    assert owner.get(endpoint, params={"material_ids": [first["id"], outside["id"]]}).status_code == 404
    body = {"message": "Сопоставь материалы", "model": "gpt-6-test", "provider": "chatgpt"}
    answer = owner.post(endpoint, params=query, json=body).raise_for_status().json()
    assert {item["material_id"] for item in answer["sources"]} == set(ids)
    reverse = owner.get(endpoint, params={"material_ids": ids[::-1]}).raise_for_status().json()
    assert len(reverse["turns"]) == 2
    assert owner.get(endpoint, params={"material_id": first["id"]}).json()["turns"] == []
    chat = owner.get(endpoint + "/history").raise_for_status().json()[0]
    assert chat["source"] == {"kind": "materials", "ids": sorted(ids)}
    assert chat["title"] == body["message"]
    assert chat["updated_at"]
    assert other.get(endpoint + "/history").status_code == 404
    followed_up = owner.post(endpoint, params=query, json=body | {"revision": 1})
    assert followed_up.raise_for_status().json()["revision"] == 2

    materials = base + "/materials"
    assert owner.request("DELETE", materials, json={"material_ids": [*ids, outside["id"]]}).status_code == 404
    assert owner.get(endpoint, params=query).json()["materials"] == 2
    assert owner.request("DELETE", materials, json=query).status_code == 204
    assert {item["id"] for item in owner.get(materials).json()} == {untouched["id"]}
    assert owner.get(endpoint, params=query).status_code == 404
    assert owner.get(endpoint + "/history").json() == []
