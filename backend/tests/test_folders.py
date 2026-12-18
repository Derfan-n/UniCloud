from io import BytesIO
from shutil import copyfile
from uuid import uuid4

import psycopg
from psycopg import sql
from psycopg.conninfo import make_conninfo

from app import migrate
from conftest import serve_scenario
from test_api import PDF, create, register, subject


def folder(owner, base, sid, name):
    return owner.post(
        base + "/folders", json={"subject_id": sid, "name": name},
    ).raise_for_status().json()


def move(owner, base, sid, mids, **changes):
    return owner.post(
        base + "/folders/move",
        json={"subject_id": sid, "material_ids": mids, "request_id": str(uuid4()), **changes},
    )


def test_folder_lifecycle_maintains_original_bytes_notes_and_tags(scenario):
    owner = scenario.owner
    _, base = register(owner)
    sid = subject(owner, base)
    assert owner.get(base + "/folders").json() == []
    f = folder(owner, base, sid, "  ЛР4  ")
    assert f == {"id": f["id"], "name": "ЛР4", "subject_id": sid, "material_count": 0}
    tag = owner.post(base + "/tags", json={"name":"Работа"}).raise_for_status().json()["id"]
    pdf = owner.post(
        base + "/materials", data={"subject_id":sid, "folder_id":f["id"], "title":"Методичка", "author":"А. В.", "tag_id":tag},
        files={"file":("Файл ЛР4.pdf", BytesIO(PDF), "application/pdf")},
    ).raise_for_status().json()
    note = create(owner, base, sid, note="Материал в папке")
    moved = move(owner, base, sid, [note["id"]], folder_id=f["id"]).raise_for_status().json()
    assert moved["folder"]["material_count"] == 2
    assert owner.patch(base + "/folders/" + f["id"], json={"name":"Итоговая"}).json()["name"] == "Итоговая"
    assert owner.delete(base + "/folders/" + f["id"]).status_code == 204
    assert owner.get(base + "/folders", params={"subject_id":sid}).json() == []
    for material in owner.get(base + "/materials").json():
        assert material["folder_id"] is None
        if material["id"] == pdf["id"]:
            assert (material["author"], material["tag_id"]) == ("А. В.", tag)
            assert owner.get(material["open_url"]).content == PDF
        else:
            assert material["note_text"] == note["note_text"]


def test_folder_names_validate_and_cannot_collide_within_subject(scenario):
    owner = scenario.owner
    _, base = register(owner)
    sid = subject(owner, base)
    other = subject(owner, base, "Математика")
    f = folder(owner, base, sid, "Лабораторные")
    g = folder(owner, base, sid, "Проекты")
    assert folder(owner, base, other, "ЛАБОРАТОРНЫЕ")["name"] == "ЛАБОРАТОРНЫЕ"
    for name in ("", "  ", "с\x00бой", "a" * 201):
        assert owner.post(base + "/folders", json={"subject_id":sid, "name":name}).status_code == 422
    assert owner.patch(base + "/folders/" + g["id"], json={"name":"ЛАБОРАТОРНЫЕ"}).status_code == 409
    assert owner.patch(base + "/folders/" + f["id"], json={"name":"ЛАБОРАТОРНЫЕ"}).status_code == 200
    assert owner.delete(base + "/folders/" + str(uuid4())).status_code == 404


def test_batch_move_replays_once_and_can_move_between_folders_then_to_subject(scenario):
    owner = scenario.owner
    _, base = register(owner)
    sid = subject(owner, base)
    mids = [create(owner, base, sid, note=text)["id"] for text in ("Атомарность", "Согласованность")]
    body = {
        "subject_id": sid, "material_ids": mids, "name":"ЛР4", "request_id":str(uuid4()),
        "expected_folders":{mid:None for mid in mids},
    }
    created = owner.post(base + "/folders/move", json=body).raise_for_status().json()
    assert owner.post(base + "/folders/move", json=body | {"material_ids":mids[::-1]}).json() == created
    assert owner.post(base + "/folders/move", json=body | {"name":"Другая"}).status_code == 409
    (first,) = owner.get(base + "/folders").json()
    assert first["material_count"] == 2
    second = folder(owner, base, sid, "ЛР5")
    assert move(owner, base, sid, mids, folder_id=second["id"],
                expected_folders={mid:first["id"] for mid in mids}).json()["folder"]["material_count"] == 2
    assert move(owner, base, sid, mids).raise_for_status().json()["folder"] is None
    assert all(item["material_count"] == 0 for item in owner.get(base + "/folders").json())


def test_batch_rejects_stale_and_other_subject_without_partial_changes(scenario):
    owner = scenario.owner
    _, base = register(owner)
    sid = subject(owner, base)
    wrong = subject(owner, base, "Другой предмет")
    a = create(owner, base, sid, note="Первый")
    b = create(owner, base, wrong, note="Чужой предмет")
    f = folder(owner, base, wrong, "ЛР3")
    assert move(owner, base, sid, [a["id"], b["id"]], name="Частичная").status_code == 409
    assert move(owner, base, sid, [a["id"]], folder_id=f["id"]).status_code == 404
    assert move(owner, base, sid, [], name="Пустая").status_code == 422
    assert move(owner, base, sid, [a["id"], a["id"]], name="Дубль").status_code == 422
    assert owner.get(a["open_url"]).json()["folder_id"] is None
    assert owner.get(base + "/folders", params={"subject_id":sid}).json() == []
    current = move(owner, base, sid, [a["id"]], name="Актуальная").raise_for_status().json()["folder"]
    assert move(owner, base, sid, [a["id"]], expected_folders={a["id"]:None}).status_code == 409
    assert owner.get(a["open_url"]).json()["folder_id"] == current["id"]


def test_material_optional_folder_clears_after_subject_change_and_refuses_mismatch(scenario):
    owner = scenario.owner
    _, base = register(owner)
    sid, other = subject(owner, base), subject(owner, base, "Анализ")
    f = folder(owner, base, sid, "ЛР4")
    original = create(owner, base, sid, note="Свободно")
    assert original["folder_id"] is None
    changed = owner.patch(original["open_url"], json={"folder_id":f["id"]}).raise_for_status().json()
    assert changed["folder_id"] == f["id"]
    assert owner.patch(original["open_url"], json={"subject_id":other,"folder_id":f["id"]}).status_code == 404
    changed = owner.patch(original["open_url"], json={"subject_id":other}).raise_for_status().json()
    assert (changed["subject_id"], changed["folder_id"]) == (other, None)
    assert owner.post(base + "/materials", data={"subject_id":other, "folder_id":f["id"], "title":"Проверка", "note_text":"Заметка"}).status_code == 404
    assert owner.post(base + "/materials", data={"subject_id":sid, "folder_id":f["id"], "keep_unfiled":"true", "title":"Проверка", "note_text":"Заметка"}).status_code == 422


def test_search_by_folder_live_updates_and_preserves_pdf_page(scenario):
    owner = scenario.owner
    _, base = register(owner)
    sid = subject(owner, base)
    f = folder(owner, base, sid, "Лабораторная работа №4")
    folder(owner, base, sid, "ЛР40")
    folder(owner, base, sid, "ПР4")
    pdf = create(owner, base, sid, title="Методичка")
    move(owner, base, sid, [pdf["id"]], folder_id=f["id"]).raise_for_status()
    def search(query):
        return owner.get(base + "/search", params={"q":query}).raise_for_status().json()
    scenario.search.matches = [{"material_id":pdf["id"],"page":2,"pages":[2,1],"snippet":"Спектр"}]
    hit = search("ЛР4")
    assert [row["id"] for row in hit["folders"]] == [f["id"]]
    (item,) = hit["items"]
    assert (item["subject_id"], item["folder_name"], item["pages"]) == (sid, f["name"], [2,1])
    scenario.search.matches = []
    scenario.search.search_status = 503
    assert search("ЛР4")["items"][0]["material_id"] == pdf["id"]
    scenario.search.search_status = 200
    owner.patch(base + "/folders/" + f["id"], json={"name":"Итоговая"}).raise_for_status()
    assert search("ЛР4") == {"items":[], "folders":[]}
    assert [item["material_id"] for item in search("Итоговая")["items"]] == [pdf["id"]]
    move(owner, base, sid, [pdf["id"]]).raise_for_status()
    assert search("Итоговая")["items"] == []
    owner.delete(base + "/folders/" + f["id"]).raise_for_status()
    assert search("Итоговая") == {"items":[], "folders":[]}


def test_search_by_work_number_and_folder_title_words(scenario):
    owner = scenario.owner
    _, base = register(owner)
    sid = subject(owner, base)
    target = folder(owner, base, sid, "ЛР4 — Проектирование")
    same_work = folder(owner, base, sid, "ЛР4 — Кодирование")
    lab_40 = folder(owner, base, sid, "ЛР40 — Проектирование")
    practice_4 = folder(owner, base, sid, "ПР4 — Проектирование")
    material_ids = {}
    for destination in (target, same_work, lab_40, practice_4):
        material = create(owner, base, sid, title="Методичка")
        move(owner, base, sid, [material["id"]], folder_id=destination["id"]).raise_for_status()
        material_ids[destination["id"]] = material["id"]

    scenario.search.matches = [
        {"material_id": material_ids[lab_40["id"]]},
        {"material_id": material_ids[practice_4["id"]]},
    ]
    for query in ("ЛР4 проектирование", "Проектирование ЛР №4"):
        result = owner.get(base + "/search", params={"q": query}).raise_for_status().json()
        assert [row["id"] for row in result["folders"]] == [target["id"]]
        (item,) = result["items"]
        assert item["material_id"] == material_ids[target["id"]]
        assert item["folder_name"] == target["name"]


def test_folder_upgrade_preserves_old_untagged_and_tagged_materials(database_urls, tmp_path, monkeypatch):
    users, docs = database_urls
    schema = f"folders_prev_{uuid4().hex}"
    legacy_docs = make_conninfo(docs, options=f"-csearch_path={schema}")
    legacy_dir = tmp_path / "legacy"
    (legacy_dir / "documents").mkdir(parents=True)
    for path in (migrate.MIGRATIONS / "documents").glob("00[1-4]_*.sql"):
        copyfile(path, legacy_dir / "documents" / path.name)
    identifier = sql.Identifier(schema)
    with psycopg.connect(docs, autocommit=True) as db:
        db.execute(sql.SQL("CREATE SCHEMA {}").format(identifier))
        try:
            with monkeypatch.context() as legacy:
                legacy.setattr(migrate, "MIGRATIONS", legacy_dir)
                migrate.migrate(legacy_docs, "documents")
            with serve_scenario((users, legacy_docs), tmp_path / "originals") as app:
                owner = app.owner
                _, base = register(owner)
                wid = base.rsplit("/", 1)[-1]
                sid = subject(owner, base)
                tag_id = owner.post(base + "/tags", json={"name":"Старый тег"}).raise_for_status().json()["id"]
                a, b = uuid4(), uuid4()
                with psycopg.connect(legacy_docs) as conn:
                    key = f"{wid}/{a}.pdf"
                    full_path = app.settings.storage_root / key
                    full_path.parent.mkdir(parents=True)
                    full_path.write_bytes(PDF)
                    for mid, tag, kind, storage_key, note in (
                        (a, tag_id, "pdf", key, None), (b, None, "note", None, "Старая заметка")
                    ):
                        conn.execute("""
                           INSERT INTO materials
                             (id,workspace_id,subject_id,tag_id,title,author,file_type,storage_key,note_text,content_hash)
                           VALUES (%s,%s,%s,%s,'Старое название','Преподаватель',%s,%s,%s,%s)
                        """, (mid,wid,sid,tag,kind,storage_key,note,str(mid)))
                migrate.migrate(legacy_docs, "documents")
                migrate.migrate(legacy_docs, "documents")
                materials = {m["id"]:m for m in owner.get(base + "/materials").raise_for_status().json()}
                assert all(m["folder_id"] is None and m["subject_id"] == sid and m["author"] == "Преподаватель" for m in materials.values())
                assert materials[str(a)]["tag_id"] == tag_id
                assert owner.get(materials[str(a)]["open_url"]).content == PDF
                assert materials[str(b)]["tag_id"] is None and materials[str(b)]["note_text"] == "Старая заметка"
                assert owner.get(base + "/folders").json() == []
        finally:
            db.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(identifier))


def test_other_workspace_folders_cannot_be_renamed_deleted_or_used_for_placement(scenario):
    owner, friend = scenario.owner, scenario.browser()
    _, mine = register(owner)
    _, theirs = register(friend)
    own_subject = subject(owner, mine)
    their_subject = subject(friend, theirs)
    protected = folder(friend, theirs, their_subject, "Личные")
    material = create(owner, mine, own_subject, note="Мой текст")
    url = f"{mine}/folders/{protected['id']}"
    assert owner.patch(url, json={"name":"Другое имя"}).status_code == 404
    assert owner.delete(url).status_code == 404
    assert owner.patch(material["open_url"], json={"folder_id":protected["id"]}).status_code == 404
    assert owner.get(material["open_url"]).json()["folder_id"] is None
    assert friend.get(theirs + "/folders").json() == [protected]


def test_batch_new_folder_collision_keeps_every_material_and_the_existing_folder(scenario):
    owner = scenario.owner
    _, base = register(owner)
    sid = subject(owner, base)
    existing = folder(owner, base, sid, "ЛР4")
    a = create(owner, base, sid, note="Первый материал")
    b = create(owner, base, sid, note="Второй материал")
    assert move(owner, base, sid, [a["id"], b["id"]], name="лр4").status_code == 409
    assert owner.get(base + "/folders").json() == [existing]
    assert all(owner.get(item["open_url"]).json()["folder_id"] is None for item in (a,b))
