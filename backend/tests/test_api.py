from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
from threading import Barrier
from uuid import UUID, uuid4
from zipfile import ZipFile

import psycopg
import pytest

from app.migrate import migrate


PDF = b"%PDF-1.7\ncourse notes\n%%EOF\n"
PASSWORD = "correct horse battery staple"


def register(client):
    email = f"{uuid4()}@example.test"
    result = client.post(
        "/api/auth/register", json={"email": email, "password": PASSWORD}
    )
    assert result.status_code == 201, result.text
    return email, "/api/workspaces/" + result.json()["workspace_id"]


def subject(client, base, name="Сигналы и системы"):
    response = client.post(base + "/subjects", json={"name": name})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def share(owner, base):
    response = owner.post(base + "/share-link")
    assert response.status_code == 200
    assert response.json()["url"].startswith("http://testserver/share/")
    return "/api/share/" + response.json()["url"].rsplit("/", 1)[-1] + "/accept"


def create(
    client,
    base,
    subject_id,
    *,
    content=PDF,
    filename="lecture.pdf",
    note=None,
    title="Лекция",
    tag_id=None,
    author="Лычков",
):
    data = {
        "title": title,
        "subject_id": subject_id,
    }
    if tag_id is not None:
        data["tag_id"] = tag_id
    if author is not None:
        data["author"] = author
    files = (
        {"file": (filename, content)} if note is None else {"note_text": (None, note)}
    )
    result = client.post(base + "/materials", data=data, files=files)
    assert result.status_code == 201, result.text
    return result.json()


def import_body(source, subject_id, *items):
    body = {
        "source_workspace_id": source.rsplit("/", 1)[-1],
        "items": list(items),
    }
    if subject_id is not None:
        body["subject_id"] = subject_id
    return body


def test_friend_links_are_account_bookmarks_and_respect_revocation(scenario):
    owner, friend, stranger = scenario.owner, scenario.browser(), scenario.browser()
    _, base = register(owner)
    _, friend_base = register(friend)
    register(stranger)
    title = "Лекции друга"
    original = create(owner, base, subject(owner, base), note="Конспект для общего доступа")
    accept_url = share(owner, base)
    token = accept_url.split("/")[-2]
    listing = "/api/friend-links"
    body = {"token": token, "name": title}
    assert scenario.browser().post(listing, json=body).status_code == 401
    assert owner.post(listing, json=body).status_code == 422
    bookmark = friend.post(listing, json=body).raise_for_status().json()
    assert friend.post(listing, json={"token": token}).json() == bookmark
    assert friend.get(listing).json() == [bookmark]
    assert stranger.get(listing).json() == []
    assert stranger.delete(listing + "/" + bookmark["id"]).status_code == 204
    assert friend.get(listing).json() == [bookmark]

    materials = base + "/materials"
    assert friend.get(materials).status_code == 404
    assert friend.post(accept_url).status_code == 200
    copied = friend.post(friend_base + "/imports", json=import_body(base, None, {
        "material_id": original["id"],
    })).raise_for_status().json()
    assert copied["items"][0]["status"] == "imported"
    assert owner.delete(base + "/share-link").status_code == 204
    assert friend.get(listing).json() == [bookmark | {"path": None}]
    assert friend.post(accept_url).status_code == 404
    assert friend.get(materials).status_code == 404
    assert len(friend.get(friend_base + "/materials").json()) == 1
    assert friend.delete(listing + "/" + bookmark["id"]).status_code == 204
    assert friend.get(listing).json() == []

    folder_subject = subject(owner, base, "Лабораторные")
    folder = owner.post(base + "/folders", json={
        "subject_id": folder_subject, "name": "Методички",
    }).raise_for_status().json()
    folder_url = base + "/folders/" + folder["id"]
    link = owner.post(folder_url + "/share-link").raise_for_status().json()["url"]
    saved_folder = friend.post(listing, json={"token": link.rsplit("/", 1)[-1]}).raise_for_status().json()
    assert saved_folder["name"] == folder["name"]
    assert friend.get(listing).json() == [saved_folder]
    assert owner.delete(folder_url).status_code == 204
    assert friend.get(listing).json() == [saved_folder | {"path": None}]


def assert_tags(client, base, expected):
    response = client.get(base + "/tags")
    assert response.status_code == 200
    assert response.json() == [
        {"id": tag_id, "name": name} for tag_id, name in sorted(expected.items())
    ]


def test_tag_migration_preserves_existing_materials(legacy_scenario):
    owner, friend = legacy_scenario.owner, legacy_scenario.browser()
    _, base = register(owner)
    _, other_base = register(friend)
    existing_tag = (
        owner.post(base + "/tags", json={"name": "ОТЧЁТ"}).raise_for_status().json()
    )
    records = [
        (client, workspace, subject(client, workspace), uuid4())
        for client, workspace in ((owner, base), (friend, other_base))
    ]
    url = legacy_scenario.settings.documents_database_url
    with psycopg.connect(url) as conn:
        for _, workspace, subject_id, material_id in records:
            conn.execute(
                """
                INSERT INTO materials
                    (id, workspace_id, subject_id, tag_id, title, file_type, note_text, content_hash)
                VALUES (%s, %s, %s, 'report', 'Старый отчёт', 'note', 'Текст', 'example')
                """,
                (material_id, workspace.rsplit("/", 1)[-1], subject_id),
            )
    for _ in range(2):
        migrate(url, "documents")
    migrated_ids = []
    for client, workspace, subject_id, material_id in records:
        old = (
            client.get(f"{workspace}/materials/{material_id}").raise_for_status().json()
        )
        assert (
            old["title"],
            old["note_text"],
            old["subject_id"],
            old["is_imported"],
        ) == (
            "Старый отчёт",
            "Текст",
            subject_id,
            False,
        )
        migrated_ids.append(old["tag_id"])
    assert migrated_ids[0] == existing_tag["id"]
    assert migrated_ids[1] not in {None, "report", migrated_ids[0]}
    assert_tags(owner, base, {migrated_ids[0]: "ОТЧЁТ"})
    assert_tags(friend, other_base, {migrated_ids[1]: "отчёт"})
    with psycopg.connect(url) as conn:
        assert conn.execute("SELECT COUNT(*) FROM tags").fetchone()[0] == 2


def test_personal_tag_validation_and_concurrent_deduplication(scenario):
    owner = scenario.owner
    _, base = register(owner)
    assert_tags(owner, base, {})
    for name in ("   ", "x" * 51, "x\x00y"):
        assert owner.post(base + "/tags", json={"name": name}).status_code == 422
    for name in ("я", "я" * 50):
        response = owner.post(base + "/tags", json={"name": f" {name} "})
        assert response.status_code == 201
        assert response.json()["name"] == name
    custom = owner.post(base + "/tags", json={"name": " ЛЕКЦИЯ "})
    assert custom.status_code == 201
    assert custom.json()["name"] == "ЛЕКЦИЯ"
    assert custom.json()["id"] != "lecture"

    barrier = Barrier(2)
    cookies = dict(owner.cookies)

    def add_tag(name):
        browser = scenario.browser(cookies=cookies)
        barrier.wait(timeout=5)
        return browser.post(base + "/tags", json={"name": name})

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(add_tag, [" Зачёт ", "ЗАЧЁТ"]))
    assert sorted(result.status_code for result in results) == [200, 201]
    assert results[0].json() == results[1].json()
    tag = results[0].json()
    assert tag["name"] in {"Зачёт", "ЗАЧЁТ"}
    duplicate = owner.post(base + "/tags", json={"name": "зачёт"})
    assert duplicate.status_code == 200
    assert duplicate.json() == tag


def test_private_tags_and_import(scenario):
    owner, friend, guest = scenario.owner, scenario.browser(), scenario.browser()
    _, source = register(owner)
    _, destination = register(friend)
    source_subject = subject(owner, source)
    untagged_subject = subject(owner, source, "Теория вероятностей")
    destination_subject = subject(friend, destination, "СИГНАЛЫ И СИСТЕМЫ")
    source_tags = [
        owner.post(source + "/tags", json={"name": name}).raise_for_status().json()
        for name in ("Зачёт", "Практикум")
    ]
    assert_tags(friend, destination, {})
    data = {
        "title": "Материал",
        "subject_id": destination_subject,
        "tag_id": source_tags[0]["id"],
        "note_text": "Ответы",
    }
    materials = [
        create(owner, source, source_subject, note=tag["name"], tag_id=tag["id"])
        for tag in source_tags
    ]
    materials.append(
        create(
            owner,
            source,
            untagged_subject,
            note="Теорема",
            title="Условная вероятность",
            author=None,
        )
    )
    assert all(not material["is_imported"] for material in materials)
    accept_url = share(owner, source)
    for browser in (guest, friend):
        assert browser.get(source + "/tags").status_code == 404
        browser.post(accept_url).raise_for_status()
        assert_tags(
            browser,
            source,
            {tag["id"]: tag["name"] for tag in source_tags},
        )
        assert browser.post(source + "/tags", json={"name": "Чужой"}).status_code == 403
    assert friend.post(destination + "/materials", data=data).status_code == 422

    existing_tag = (
        friend.post(destination + "/tags", json={"name": "ЗАЧЁТ"})
        .raise_for_status()
        .json()
    )
    assert existing_tag["id"] != source_tags[0]["id"]
    result = friend.post(
        destination + "/imports",
        json=import_body(
            source,
            None,
            *({"material_id": item["id"]} for item in materials),
        ),
    )
    imported = result.raise_for_status().json()["items"]
    assert [item["status"] for item in imported] == ["imported"] * len(materials)
    copy_ids = [item["material_id"] for item in imported]
    owner.delete(source + "/share-link").raise_for_status()
    assert friend.get(source + "/tags").status_code == 404
    assert guest.get(source + "/tags").status_code == 404
    copies = [
        friend.get(f"{destination}/materials/{copy_id}").raise_for_status().json()
        for copy_id in copy_ids
    ]
    assert copies[0]["tag_id"] == existing_tag["id"]
    assert copies[1]["tag_id"] != source_tags[1]["id"]
    assert copies[2]["tag_id"] is None
    assert all(copy["is_imported"] for copy in copies)
    for original, copy in zip(materials, copies, strict=True):
        assert (copy["title"], copy["author"], copy["note_text"]) == (
            original["title"],
            original["author"],
            original["note_text"],
        )
    assert copies[0]["subject_id"] == copies[1]["subject_id"] == destination_subject
    assert copies[2]["subject_id"] != untagged_subject
    assert friend.get(destination + "/subjects").json() == [
        {"id": destination_subject, "name": "СИГНАЛЫ И СИСТЕМЫ"},
        {"id": copies[2]["subject_id"], "name": "Теория вероятностей"},
    ]
    assert [
        row["id"] for row in friend.get(destination + "/materials").json()
    ] == copy_ids[::-1]
    assert_tags(
        friend,
        destination,
        {existing_tag["id"]: "ЗАЧЁТ", copies[1]["tag_id"]: "Практикум"},
    )
    with psycopg.connect(scenario.settings.documents_database_url) as conn:
        indexed_tags = conn.execute(
            """
            SELECT m.id, t.name FROM materials m LEFT JOIN tags t ON t.id = m.tag_id
            WHERE m.workspace_id = %s AND m.id = ANY(%s)
            """,
            (destination.rsplit("/", 1)[-1], [UUID(copy_id) for copy_id in copy_ids]),
        ).fetchall()
    assert {str(material_id): name for material_id, name in indexed_tags} == dict(
        zip(copy_ids, ("ЗАЧЁТ", "Практикум", None), strict=True)
    )
    assert scenario.search.indexes[-len(copy_ids) :] == [
        {"workspace_id": destination.rsplit("/", 1)[-1], "material_id": copy_id}
        for copy_id in copy_ids
    ]
    scenario.search.matches = [{"material_id": copy_id} for copy_id in copy_ids]
    found = friend.get(
        destination + "/search", params={"q": "Зачёт"}
    ).raise_for_status()
    assert [item["material_id"] for item in found.json()["items"]] == copy_ids


def test_patch_material_updates_metadata_and_reindexes_once(scenario):
    owner, friend = scenario.owner, scenario.browser()
    _, base = register(owner)
    _, foreign = register(friend)
    own_subject = subject(owner, base)
    next_subject = subject(owner, base, "Математика")
    foreign_subject = subject(friend, foreign)
    tag = (
        owner.post(base + "/tags", json={"name": "Практика"}).raise_for_status().json()
    )
    foreign_tag = (
        friend.post(foreign + "/tags", json={"name": "Чужой"}).raise_for_status().json()
    )
    material = create(owner, base, own_subject, note="Материал для проверки")
    url = material["open_url"]
    assert material["tag_id"] is None and material["is_imported"] is False

    assert friend.patch(url, json={"author": "Друг"}).status_code == 404
    assert owner.patch(url, json={"subject_id": foreign_subject}).status_code == 404
    assert owner.patch(url, json={"tag_id": foreign_tag["id"]}).status_code == 422
    for field in ("title", "subject_id"):
        assert owner.patch(url, json={field: None}).status_code == 422
    assert owner.get(url).json() == material
    assert len(scenario.search.indexes) == 1

    patch = {
        "title": " Новое название ",
        "author": " Новый автор ",
        "subject_id": next_subject,
        "tag_id": tag["id"],
    }
    revised = owner.patch(url, json=patch).raise_for_status().json()
    assert revised == {
        **material,
        **patch,
        "title": "Новое название",
        "author": "Новый автор",
    }
    assert owner.get(url).json() == revised
    assert (
        owner.get(base + "/materials", params={"subject_id": own_subject}).json() == []
    )
    assert owner.get(
        base + "/materials", params={"subject_id": next_subject}
    ).json() == [revised]
    assert owner.patch(url, json=patch).raise_for_status().json() == revised
    assert len(scenario.search.indexes) == 2

    cleared = (
        owner.patch(url, json={"author": None, "tag_id": None})
        .raise_for_status()
        .json()
    )
    assert cleared == {**revised, "author": None, "tag_id": None}
    assert len(scenario.search.indexes) == 3


def test_session_and_origin(scenario):
    owner = scenario.owner
    email, base = register(owner)
    assert owner.get("/api/me").json()["workspace_id"] == base.rsplit("/", 1)[-1]
    assert owner.get(base).json()["can_edit"] is True
    assert (
        owner.post(
            "/api/auth/register", json={"email": email.upper(), "password": PASSWORD}
        ).status_code
        == 409
    )
    cross_site = owner.post(
        base + "/subjects",
        json={"name": "Чужой запрос"},
        headers={"Origin": "https://elsewhere.test"},
    )
    assert cross_site.status_code == 403
    assert cross_site.json()["error"]["code"] == "invalid_origin"

    stale = scenario.browser(cookies=dict(owner.cookies))
    assert owner.post("/api/auth/logout").status_code == 204
    assert stale.get("/api/me").status_code == 401
    assert owner.get(base).status_code == 404
    assert (
        owner.post(
            "/api/auth/login", json={"email": email, "password": "wrong"}
        ).status_code
        == 401
    )
    assert (
        owner.post(
            "/api/auth/login", json={"email": email.upper(), "password": PASSWORD}
        ).status_code
        == 200
    )
    assert owner.get(base).status_code == 200


def test_two_accounts_guest_and_revocation(scenario):
    owner = scenario.owner
    friend, guest = scenario.browser(), scenario.browser()
    _, source = register(owner)
    _, destination = register(friend)
    source_subject = subject(owner, source)
    destination_subject = subject(friend, destination)
    lecture = create(owner, source, source_subject)
    file_url = lecture["open_url"]
    material_url = file_url.removesuffix("/file")
    assert owner.get(file_url).content == PDF
    for browser in (friend, guest):
        assert browser.get(source).status_code == 404
        assert browser.get(material_url).status_code == 404
        assert browser.get(file_url).status_code == 404
        assert (
            browser.get(source + "/search", params={"q": "Лычков"}).status_code == 404
        )
    assert scenario.search.queries == []
    assert (
        friend.get(destination + f"/materials/{lecture['id']}/file").status_code == 404
    )
    assert owner.get(destination).status_code == 404

    accept_url = share(owner, source)
    assert share(owner, source) == accept_url
    assert guest.post(accept_url).json()["workspace_id"] == source.rsplit("/", 1)[-1]
    assert friend.post(accept_url).status_code == 200
    assert guest.get("/api/me").status_code == 401
    for browser in (guest, friend):
        assert browser.get(source).json()["can_edit"] is False
        assert browser.get(file_url).content == PDF
        assert browser.get(source + "/subjects").json()[0]["id"] == source_subject
        assert browser.get(source + "/tags").status_code == 200
        assert (
            browser.post(source + "/subjects", json={"name": "Запрещено"}).status_code
            == 403
        )
        assert browser.post(source + "/share-link").status_code == 403
        assert browser.delete(source + "/share-link").status_code == 403
        assert browser.delete(material_url).status_code == 403
        assert (
            browser.patch(material_url, json={"title": "Запрещено"}).status_code == 403
        )
        assert (
            browser.post(
                source + "/materials",
                data={
                    "title": "Запрещено",
                    "subject_id": source_subject,
                    "note_text": "Текст",
                },
            ).status_code
            == 403
        )

    second = create(owner, source, source_subject, note="Новое")
    assert guest.get(second["open_url"]).json()["note_text"] == "Новое"
    assert guest.get(destination).status_code == 404
    body = import_body(source, destination_subject, {"material_id": lecture["id"]})
    assert guest.post(destination + "/imports", json=body).status_code == 401
    assert friend.post(source + "/imports", json=body).status_code == 403

    assert owner.delete(source + "/share-link").status_code == 204
    assert guest.post(accept_url).status_code == 404
    for browser in (guest, friend):
        assert browser.get(file_url).status_code == 404
        assert (
            browser.get(source + "/search", params={"q": "Лычков"}).status_code == 404
        )
    assert friend.post(destination + "/imports", json=body).status_code == 404
    assert owner.get(file_url).content == PDF
    replacement = share(owner, source)
    assert replacement != accept_url
    assert guest.get(file_url).status_code == 404
    assert guest.post(replacement).status_code == 200
    assert guest.get(file_url).status_code == 200


def test_search_checks_workspace_and_preserves_order(scenario):
    owner = scenario.owner
    friend, guest = scenario.browser(), scenario.browser()
    _, source = register(owner)
    _, destination = register(friend)
    source_subject = subject(owner, source)
    lecture = create(owner, source, source_subject)
    note = create(owner, source, source_subject, note="Сигналы")
    foreign = create(friend, destination, subject(friend, destination), note="Сигналы")
    assert guest.post(share(owner, source)).status_code == 200
    scenario.search.matches = [
        {"material_id": lecture["id"], "page": 12, "snippet": "Преобразование Фурье"},
        {"material_id": foreign["id"], "page": 1},
        {"material_id": note["id"], "page": 1},
        {"material_id": str(uuid4())},
    ]

    assert guest.get(source + "/search", params={"q": "   "}).json() == {
        "items": [], "folders": [],
    }
    response = guest.get(source + "/search", params={"q": "  Фурье  "})
    assert response.status_code == 200
    assert scenario.search.queries == [
        {"workspace_id": source.rsplit("/", 1)[-1], "query": "Фурье"}
    ]
    assert response.json() == {
        "items": [
            {
                "material_id": lecture["id"],
                "title": "Лекция",
                "subject": "Сигналы и системы",
                "subject_id": source_subject,
                "folder_id": None,
                "folder_name": None,
                "file_type": "pdf",
                "page": 12,
                "snippet": "Преобразование Фурье",
                "open_url": lecture["open_url"],
            },
            {
                "material_id": note["id"],
                "title": "Лекция",
                "subject": "Сигналы и системы",
                "subject_id": source_subject,
                "folder_id": None,
                "folder_name": None,
                "file_type": "note",
                "page": None,
                "snippet": None,
                "open_url": note["open_url"],
            },
        ],
        "folders": [],
    }
    scenario.search.matches = []
    assert guest.get(source + "/search", params={"q": "нет"}).json() == {"items": [], "folders": []}
    scenario.search.matches = [{"material_id": "invalid"}]
    assert guest.get(source + "/search", params={"q": "fail"}).status_code == 502
    scenario.search.search_status = 500
    assert guest.get(source + "/search", params={"q": "fail"}).status_code == 503


def test_import_dedupe_rename_and_independent_file(scenario):
    owner = scenario.owner
    friend = scenario.browser()
    _, source = register(owner)
    source_subject = subject(owner, source)
    lecture = create(owner, source, source_subject)
    assert friend.post(share(owner, source)).status_code == 200
    _, destination = register(friend)
    destination_subject = subject(friend, destination)
    body = import_body(
        source,
        destination_subject,
        {"material_id": lecture["id"], "title": "Моя копия"},
    )
    response = friend.post(destination + "/imports", json=body)
    assert response.status_code == 200, response.text
    (copied,) = response.json()["items"]
    assert copied["status"] == "imported"
    copy_id = copied["material_id"]
    assert copy_id != lecture["id"]
    copy_url = f"{destination}/materials/{copy_id}"
    assert friend.get(copy_url).json()["title"] == "Моя копия"

    (repeated,) = friend.post(destination + "/imports", json=body).json()["items"]
    assert repeated == {**copied, "status": "already_exists"}
    assert len(friend.get(destination + "/materials").json()) == 1
    assert len(scenario.search.indexes) == 2

    response = friend.patch(copy_url, json={"title": "Фурье для экзамена"})
    assert response.json()["title"] == "Фурье для экзамена"
    assert response.json()["status"] == "pending"
    assert scenario.search.indexes[-2:] == [
        {"workspace_id": destination.rsplit("/", 1)[-1], "material_id": copy_id},
        {"workspace_id": destination.rsplit("/", 1)[-1], "material_id": copy_id},
    ]
    assert (
        owner.get(lecture["open_url"].removesuffix("/file")).json()["title"] == "Лекция"
    )
    scenario.search.matches = [{"material_id": copy_id}, {"material_id": lecture["id"]}]
    found = friend.get(
        destination + "/search", params={"q": "Фурье для экзамена"}
    ).json()["items"]
    assert [match["title"] for match in found] == ["Фурье для экзамена"]

    assert owner.delete(source + "/share-link").status_code == 204
    assert friend.post(destination + "/imports", json=body).status_code == 404
    key = f"{source.rsplit('/', 1)[-1]}/{lecture['id']}.pdf"
    assert (scenario.settings.storage_root / key).is_file()
    assert owner.delete(lecture["open_url"].removesuffix("/file")).status_code == 204
    assert owner.get(lecture["open_url"]).status_code == 404
    assert not (scenario.settings.storage_root / key).exists()
    assert friend.get(copy_url + "/file").content == PDF


def test_import_hash_matches_existing_across_subjects(scenario):
    owner, friend = scenario.owner, scenario.browser()
    _, source = register(owner)
    _, destination = register(friend)
    source_subject = subject(owner, source, "Только дубликаты")
    source_new_subject = subject(owner, source, "Другой предмет")
    existing_subject = subject(friend, destination)
    import_subject = subject(friend, destination, "Другой предмет")
    duplicate_tag = (
        owner.post(source + "/tags", json={"name": "Дубликат"})
        .raise_for_status()
        .json()
    )
    original = create(owner, source, source_subject, tag_id=duplicate_tag["id"])
    same_name = create(owner, source, source_new_subject, content=PDF + b"different")
    note = create(owner, source, source_subject, note="  Теорема\r\nПример\r")
    existing = create(friend, destination, existing_subject, title="Другой заголовок")
    existing_note = create(
        friend, destination, existing_subject, note="Теорема\nПример"
    )
    assert friend.post(share(owner, source)).status_code == 200
    body = import_body(
        source,
        None,
        *({"material_id": m["id"]} for m in (original, note, same_name)),
    )
    results = friend.post(destination + "/imports", json=body).json()["items"]
    assert [item["status"] for item in results] == [
        "already_exists",
        "already_exists",
        "imported",
    ]
    assert [item["material_id"] for item in results[:2]] == [
        existing["id"],
        existing_note["id"],
    ]
    selected = friend.get(
        destination + "/materials", params={"subject_id": import_subject}
    ).json()
    assert [row["id"] for row in selected] == [results[2]["material_id"]]
    assert selected[0]["title"] == "Лекция"
    assert [row["id"] for row in friend.get(destination + "/subjects").json()] == [
        import_subject,
        existing_subject,
    ]
    assert_tags(friend, destination, {})


def test_concurrent_imports_save_one_copy(scenario):
    owner, friend = scenario.owner, scenario.browser()
    _, source = register(owner)
    _, destination = register(friend)
    lecture = create(owner, source, subject(owner, source))
    assert friend.post(share(owner, source)).status_code == 200
    body = import_body(source, None, {"material_id": lecture["id"]})
    barrier = Barrier(2)

    def send():
        client = scenario.browser(cookies=dict(friend.cookies))
        barrier.wait(timeout=5)
        response = client.post(destination + "/imports", json=body)
        assert response.status_code == 200, response.text
        return response.json()["items"][0]

    with ThreadPoolExecutor(max_workers=2) as threads:
        first = threads.submit(send)
        second = threads.submit(send)
        items = [first.result(), second.result()]
    assert {item["status"] for item in items} == {"imported", "already_exists"}
    assert len({item["material_id"] for item in items}) == 1
    assert len(scenario.search.indexes) == 2
    assert len(friend.get(destination + "/materials").json()) == 1
    assert len(friend.get(destination + "/subjects").json()) == 1


def test_import_rolls_back_if_batch_contains_foreign_material(scenario):
    owner, friend = scenario.owner, scenario.browser()
    _, source = register(owner)
    _, destination = register(friend)
    source_subject = subject(owner, source)
    destination_subject = subject(friend, destination, "Личный предмет")
    tag = (
        owner.post(source + "/tags", json={"name": "Общий материал"})
        .raise_for_status()
        .json()
    )
    available = create(owner, source, source_subject, tag_id=tag["id"])
    hidden = create(friend, destination, destination_subject, note="Личное")
    assert friend.post(share(owner, source)).status_code == 200
    bad_target = import_body(source, source_subject, {"material_id": available["id"]})
    assert friend.post(destination + "/imports", json=bad_target).status_code == 404
    body = import_body(
        source,
        None,
        {"material_id": available["id"]},
        {"material_id": hidden["id"]},
    )
    assert friend.post(destination + "/imports", json=body).status_code == 404
    assert friend.get(destination + "/materials").json() == [hidden]
    assert friend.get(destination + "/subjects").json() == [
        {"id": destination_subject, "name": "Личный предмет"}
    ]
    assert_tags(friend, destination, {})
    disk_files = list(scenario.settings.storage_root.rglob("*.pdf"))
    assert [path.stem for path in disk_files] == [available["id"]]


def docx_bytes():
    buf = BytesIO()
    with ZipFile(buf, "w") as archive:
        archive.writestr("[Content_Types].xml", "<Types/>")
        archive.writestr("word/document.xml", "<document/>")
    return buf.getvalue()


@pytest.mark.parametrize(
    ("filename", "content", "media_type", "disposition"),
    [
        ("lecture.pdf", PDF, "application/pdf", "inline"),
        ("page.jpeg", b"\xff\xd8\xffjpg", "image/jpeg", "inline"),
        ("page.png", b"\x89PNG\r\n\x1a\nimage", "image/png", "inline"),
        (
            "report.docx",
            docx_bytes(),
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "attachment",
        ),
    ],
    ids=["pdf", "jpg", "png", "docx"],
)
def test_file_formats_and_ranges(scenario, filename, content, media_type, disposition):
    owner = scenario.owner
    _, base = register(owner)
    material = create(
        owner, base, subject(owner, base), content=content, filename=filename
    )
    assert material["file_type"] == Path(filename).suffix[1:].replace("jpeg", "jpg")
    result = owner.get(material["open_url"])
    assert result.content == content
    assert result.headers["content-type"] == media_type
    assert result.headers["content-disposition"].startswith(disposition)
    assert result.headers["cache-control"] == "private, no-store"
    part = owner.get(material["open_url"], headers={"Range": "bytes=0-3"})
    assert part.status_code == 206
    assert part.content == content[:4]


def test_upload_validation_and_failed_search_enqueue(scenario):
    owner = scenario.owner
    _, base = register(owner)
    subject_id = subject(owner, base)
    path = base + "/materials"
    data = {"title": "Материал", "subject_id": subject_id}
    assert owner.post(path, data=data).status_code == 422
    assert owner.post(path, data={**data, "note_text": " \t "}).status_code == 422
    assert (
        owner.post(
            path, data={**data, "note_text": "Текст"}, files={"file": ("file.pdf", PDF)}
        ).status_code
        == 422
    )
    assert (
        owner.post(
            path, data={**data, "note_text": ""}, files={"file": ("file.pdf", PDF)}
        ).status_code
        == 422
    )
    assert (
        owner.post(
            path, data=data, files={"file": ("file.pdf", b"invalid")}
        ).status_code
        == 415
    )
    oversized = PDF + b"x" * scenario.settings.max_upload_bytes
    assert (
        owner.post(path, data=data, files={"file": ("file.pdf", oversized)}).status_code
        == 413
    )
    assert (
        owner.post(
            path, data={**data, "tag_id": "unknown", "note_text": "Текст"}
        ).status_code
        == 422
    )
    assert list(scenario.settings.storage_root.rglob("*.pdf")) == []

    scenario.search.index_status = 500
    note = create(owner, base, subject_id, note="Текст")
    assert note["status"] == "pending"
    assert owner.get(note["open_url"]).json()["status"] == "failed"
    assert owner.get(note["open_url"] + "/file").status_code == 404

    scenario.search.index_status = 202
    assert owner.patch(note["open_url"], json={"title": "Новое имя"}).status_code == 200
    assert owner.get(note["open_url"]).json()["status"] == "pending"


def test_pdf_page_candidates_survive_the_public_search_api(scenario):
    owner = scenario.owner
    _, source = register(owner)
    lecture = create(owner, source, subject(owner, source))
    scenario.search.matches = [
        {
            "material_id": lecture["id"],
            "page": 2,
            "pages": [2, 1, 3],
            "snippet": "Спектр",
        }
    ]
    response = owner.get(source + "/search", params={"q": "Спектр"})
    assert response.status_code == 200
    (hit,) = response.json()["items"]
    assert hit["page"] == 2
    assert hit["pages"] == [2, 1, 3]


def test_search_rejects_invalid_candidate_page_from_the_index(scenario):
    owner = scenario.owner
    _, source = register(owner)
    lecture = create(owner, source, subject(owner, source))
    scenario.search.matches = [
        {"material_id": lecture["id"], "page": 2, "pages": [2, 0]}
    ]
    response = owner.get(source + "/search", params={"q": "Спектр"})
    assert response.status_code == 502
