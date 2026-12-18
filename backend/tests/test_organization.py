from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import UUID, uuid4

import psycopg
import pytest

from app import organization
from app.errors import error
from test_api import PASSWORD, create, register, share, subject


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("ЛР4", {"lab:4"}),
        ("ЛР 4", {"lab:4"}),
        ("ЛР №4", {"lab:4"}),
        ("ЛР-4", {"lab:4"}),
        ("Лаба 4", {"lab:4"}),
        ("Заметки к лабе 4", {"lab:4"}),
        ("Лабораторная 4", {"lab:4"}),
        ("Лабораторная работа №4", {"lab:4"}),
        ("Отчет_Акатов_ЛР4.docx", {"lab:4"}),
        ("lab4", {"lab:4"}),
        ("ПР4, ПЗ 5, практическая работа №6, Практическое занятие 8", {
            "practice:4", "practice:5", "practice:6", "practice:8"
        }),
        ("ДЗ4 / Домашняя работа №5 / Домашнее задание 7 / homework6", {
            "home:4", "home:5", "home:6", "home:7"
        }),
        ("ЛР4, ЛР40 и ПР4", {"lab:4", "lab:40", "practice:4"}),
        ("XЛР4 ЛР4а ЛР0 ЛР40000 ЛР4.2", set()),
    ],
)
def test_numbered_work_variants_and_boundaries(text, expected):
    assert set(organization.numbered(text)) == expected


def layout(scenario):
    client = scenario.owner
    email, base = register(client)
    sid = subject(client, base, "ИСИТ")
    return client, email, base, sid, f"{base}/subjects/{sid}/organization"


def folder(client, base, sid, name):
    return client.post(
        base + "/folders", json={"subject_id": sid, "name": name}
    ).raise_for_status().json()


def note(client, base, sid, title, *, text="Обычный текст", tag=None, author=None):
    return create(
        client, base, sid, title=title, note=text, tag_id=tag, author=author
    )


def available(client, url):
    return client.get(url).raise_for_status().json()


@pytest.mark.parametrize(
    ("old", "new_name"),
    [
        (["ЛР1", "ЛР2"], "ЛР3"),
        (["Лабораторная работа №1", "Лабораторная работа №2"], "Лабораторная работа №3"),
    ],
)
def test_numbered_new_folder_uses_established_style_not_tag_or_author(scenario, old, new_name):
    client, _, base, sid, url = layout(scenario)
    for name in old:
        folder(client, base, sid, name)
    assert available(client, url) == []
    a = note(client, base, sid, "Методичка ЛР3")
    assert available(client, url) == []
    b = note(client, base, sid, "Отчет лабораторная №3")
    [proposal] = available(client, url)
    assert proposal["name"] == new_name and proposal["folder_id"] is None
    assert set(proposal["material_ids"]) == {a["id"], b["id"]}
    assert "номер" in proposal["reason"]


def test_recommends_existing_folder_from_original_filename_only_in_own_subject(scenario):
    client, _, base, sid, url = layout(scenario)
    right = folder(client, base, sid, "ЛР4 — Проектирование")
    other = subject(client, base, "Другой предмет")
    folder(client, base, other, "ЛР40")
    foreign = scenario.browser()
    _, foreign_base = register(foreign)
    foreign_subject = subject(foreign, foreign_base, "ИСИТ")
    folder(foreign, foreign_base, foreign_subject, "ЛР50")
    match = create(client, base, sid, title="Отчёт автора", filename="Отчет_Акатов_ЛР4.pdf")
    note(client, base, sid, "Отчёт ЛР40")
    note(client, base, sid, "Отчёт ЛР50")
    [proposal] = available(client, url)
    assert proposal["folder_id"] == right["id"]
    assert proposal["material_ids"] == [match["id"]]
    result = client.post(
        f"{url}/{proposal['id']}", json={"action": "accept"}
    ).raise_for_status().json()
    assert result["folder"]["id"] == right["id"]
    assert result["folder"]["material_count"] == 1
    assert available(client, url) == []


def test_arbitrarily_named_folder_can_match_by_two_organized_materials(scenario):
    client, _, base, sid, url = layout(scenario)
    note(client, base, sid, "Методичка ЛР4")
    note(client, base, sid, "Отчет лабораторная №4")
    [proposal] = available(client, url)
    accepted = client.post(
        f"{url}/{proposal['id']}", json={"action": "accept", "name": "Проектирование"}
    ).raise_for_status().json()
    new = note(client, base, sid, "Схема ЛР4")
    [proposal] = available(client, url)
    assert proposal["folder_id"] == accepted["folder"]["id"]
    assert proposal["name"] == "Проектирование"
    assert proposal["material_ids"] == [new["id"]]


def test_mixed_or_sparse_contents_do_not_classify_custom_folder(scenario):
    client, _, base, sid, url = layout(scenario)
    existing = folder(client, base, sid, "Проектирование")
    b = note(client, base, sid, "Материалы ЛР4")
    client.patch(f"{base}/materials/{b['id']}", json={"folder_id": existing["id"]}).raise_for_status()
    note(client, base, sid, "ЛР4 — новая схема")
    assert available(client, url) == []
    for title in ("Схема ЛР5", "Отчет ЛР4"):
        row = note(client, base, sid, title)
        client.patch(
            f"{base}/materials/{row['id']}", json={"folder_id": existing["id"]}
        ).raise_for_status()
    assert available(client, url) == []


def test_ambiguous_evidence_or_duplicate_destination_yields_no_suggestion(scenario):
    client, _, base, sid, url = layout(scenario)
    folder(client, base, sid, "ЛР4 — один")
    folder(client, base, sid, "ЛР4 — два")
    note(client, base, sid, "Отчёт ЛР4")
    note(client, base, sid, "Чистый текст", text="ЛР 4 или лабораторная работа №5")
    create(client, base, sid, title="ЛР4", filename="ЛР5.pdf")
    assert available(client, url) == []


def test_conflicting_title_and_filename_are_ignored_even_with_one_destination(scenario):
    client, _, base, sid, url = layout(scenario)
    folder(client, base, sid, "ЛР4")
    create(client, base, sid, title="ЛР4", filename="ЛР5.pdf")
    note(client, base, sid, "Введение", text="сравнивает лабораторную работу №4 и ЛР5")
    assert available(client, url) == []


@pytest.mark.parametrize("text_field", ["note_text", "extracted"])
def test_title_work_number_conflicts_with_single_number_in_text(text_field):
    material = {"title": "Отчёт ЛР4", text_field: "Лабораторная работа №5"}
    assert organization.extract_evidence(material) is None

    material[text_field] = "Лабораторная работа №4"
    evidence = organization.extract_evidence(material)
    assert evidence is not None and evidence.key == "lab:4"


def test_conflicting_note_does_not_suggest_existing_folder(scenario):
    client, _, base, sid, url = layout(scenario)
    folder(client, base, sid, "ЛР4")
    note(client, base, sid, "Отчёт ЛР4", text="Лабораторная работа №5")
    assert available(client, url) == []


def test_conflicting_work_numbers_and_same_tag_or_author_do_not_group(scenario):
    client, _, base, sid, url = layout(scenario)
    tag = client.post(base + "/tags", json={"name": "Связано"}).raise_for_status().json()["id"]
    note(client, base, sid, "Графы и деревья ЛР4", tag=tag, author="Аноним")
    note(client, base, sid, "Графы и деревья ЛР5", tag=tag, author="Аноним")
    note(client, base, sid, "Графы и деревья ЛР40", tag=tag, author="Аноним")
    note(client, base, sid, "Графы и деревья ПР4", tag=tag, author="Аноним")
    note(client, base, sid, "Отчёт", tag=tag, author="Аноним")
    note(client, base, sid, "Методичка", tag=tag, author="Аноним")
    assert available(client, url) == []


def test_specific_topic_matches_when_title_has_two_identical_significant_words(scenario):
    client, _, base, sid, url = layout(scenario)
    a = note(client, base, sid, "Заметки: дискретное преобразование")
    b = note(client, base, sid, "Дискретное преобразование — схема")
    note(client, base, sid, "Дискретное множество")
    [proposal] = available(client, url)
    assert proposal["name"] == "Дискретное преобразование"
    assert set(proposal["material_ids"]) == {a["id"], b["id"]}
    assert "тема" in proposal["reason"]


def test_snooze_remains_available_dismiss_survives_login_and_recomputation(scenario):
    client, email, base, sid, url = layout(scenario)
    current = folder(client, base, sid, "ЛР4")
    first = note(client, base, sid, "Доклад ЛР4")
    [proposal] = available(client, url)
    endpoint = f"{url}/{proposal['id']}"
    assert client.post(endpoint, json={"action": "snooze"}).json() == {"status": "snoozed"}
    assert available(client, url) == [{**proposal, "snoozed": True}]
    assert client.post(endpoint, json={"action": "dismiss"}).json() == {"status": "dismissed"}
    assert client.post(endpoint, json={"action": "dismiss"}).json() == {"status": "dismissed"}
    assert client.post(endpoint, json={"action": "accept"}).status_code == 409
    # Change the title, causing a new index revision, without changing type or number.
    client.patch(
        f"{base}/materials/{first['id']}", json={"title": "Уточнение ЛР4"}
    ).raise_for_status()
    client.post("/api/auth/logout").raise_for_status()
    client.post("/api/auth/login", json={"email": email, "password": PASSWORD}).raise_for_status()
    assert available(client, url) == []
    second = note(client, base, sid, "Другие материалы ЛР4")
    [new_proposal] = available(client, url)
    assert new_proposal["material_ids"] == [second["id"]]
    assert new_proposal["folder_id"] == current["id"]


def test_accept_subset_is_idempotent_and_excluded_material_stays_out(scenario):
    client, _, base, sid, url = layout(scenario)
    rows = [note(client, base, sid, title) for title in (
        "Методичка ЛР4", "Отчет лабораторная №4", "Заметки к лабе 4"
    )]
    [proposal] = available(client, url)
    endpoint = f"{url}/{proposal['id']}"
    assert client.post(endpoint, json={"action": "accept", "material_ids": []}).status_code == 422
    assert available(client, url) == [proposal]
    assert not client.get(base + "/folders").json()
    body = {
        "action": "accept", "name": "ЛР4 — Проектирование", "material_ids": [r["id"] for r in rows[:2]]
    }
    result = client.post(endpoint, json=body).raise_for_status().json()
    assert result["folder"]["name"] == body["name"]
    assert result["folder"]["material_count"] == 2
    assert client.post(endpoint, json={**body, "material_ids": body["material_ids"][::-1]}).json() == result
    assert client.post(endpoint, json={**body, "name": "Изменить ещё раз"}).status_code == 409
    assert len(client.get(base + "/folders").json()) == 1
    assert available(client, url) == []

    new = note(client, base, sid, "Схема ЛР4")
    [new_proposal] = available(client, url)
    assert new_proposal["folder_id"] == result["folder"]["id"]
    assert new_proposal["material_ids"] == [new["id"]]
    excluded = client.get(f"{base}/materials/{rows[2]['id']}").raise_for_status().json()
    assert excluded["folder_id"] is None
    other = folder(client, base, sid, "ЛР5")
    client.patch(
        f"{base}/materials/{excluded['id']}", json={"title": "Заметки к лабе 5"}
    ).raise_for_status()
    assert any(
        p["folder_id"] == other["id"] and p["material_ids"] == [excluded["id"]]
        for p in available(client, url)
    )


def test_confirm_rejects_stale_and_outside_selection_without_partial_move(scenario):
    client, _, base, sid, url = layout(scenario)
    a = note(client, base, sid, "Схема ЛР4")
    b = note(client, base, sid, "Отчёт к лабе 4")
    [proposal] = available(client, url)
    endpoint = f"{url}/{proposal['id']}"
    assert client.post(endpoint, json={"action": "accept", "material_ids": [str(uuid4())]}).status_code == 409
    target = folder(client, base, sid, "Ручной выбор")
    client.patch(f"{base}/materials/{a['id']}", json={"folder_id": target["id"]}).raise_for_status()
    assert client.post(endpoint, json={"action": "accept"}).status_code == 409
    assert client.get(f"{base}/materials/{b['id']}").json()["folder_id"] is None
    assert client.get(f"{base}/materials/{a['id']}").json()["folder_id"] == target["id"]
    assert len(client.get(base + "/folders").json()) == 1


def test_user_choice_to_keep_in_subject_blocks_existing_folder_hint(scenario):
    client, _, base, sid, url = layout(scenario)
    folder(client, base, sid, "ЛР4")
    a = note(client, base, sid, "Схема ЛР4")
    endpoint = f"{base}/materials/{a['id']}"
    assert len(available(client, url)) == 1
    client.patch(endpoint, json={"folder_id": None}).raise_for_status()
    assert available(client, url) == []


def test_accept_rolls_back_folder_and_all_moves_on_failure(scenario, monkeypatch):
    client, _, base, sid, url = layout(scenario)
    ids = [
        note(client, base, sid, title)["id"]
        for title in ("Схема ЛР4", "Отчёт лабораторная 4")
    ]
    [proposal] = available(client, url)
    endpoint = f"{url}/{proposal['id']}"

    def fail(*args, **kwargs):
        raise error(503, "test_transaction", "Ошибка сохранения")

    with monkeypatch.context() as patch:
        patch.setattr(organization, "record", fail)
        assert client.post(endpoint, json={"action": "accept"}).status_code == 503
    assert client.get(base + "/folders").json() == []
    assert all(client.get(f"{base}/materials/{id}").json()["folder_id"] is None for id in ids)
    assert client.post(endpoint, json={"action": "accept"}).raise_for_status().json()["folder"]["material_count"] == 2


def test_accept_concurrent_repeat_creates_only_one_folder(scenario):
    client, _, base, sid, url = layout(scenario)
    note(client, base, sid, "Методичка ЛР4")
    note(client, base, sid, "Отчет ЛР4")
    [proposal] = available(client, url)
    endpoint = f"{url}/{proposal['id']}"
    barrier = Barrier(2)

    def send():
        browser = scenario.browser(cookies=dict(client.cookies))
        try:
            barrier.wait(timeout=10)
            return browser.post(endpoint, json={"action": "accept"}).raise_for_status().json()
        finally:
            browser.close()

    with ThreadPoolExecutor(2) as pool:
        a, b = [pool.submit(send) for _ in range(2)]
        assert a.result(timeout=30) == b.result(timeout=30)
    assert len(client.get(base + "/folders").json()) == 1


def test_organization_is_private_even_to_reader_and_foreign_account(scenario):
    client, _, base, sid, url = layout(scenario)
    note(client, base, sid, "ЛР4")
    note(client, base, sid, "К Лабе 4")
    [proposal] = available(client, url)
    accept = share(client, base)
    guest = scenario.browser()
    guest.post(accept).raise_for_status()
    assert guest.get(url).status_code == 403
    assert guest.post(f"{url}/{proposal['id']}", json={"action": "accept"}).status_code == 403
    stranger = scenario.browser()
    register(stranger)
    assert stranger.get(url).status_code == 404
    assert client.get(f"{base}/subjects/{uuid4()}/organization").status_code == 404


def test_weak_notes_without_number_are_ignored_and_search_outage_keeps_rules(scenario):
    client, _, base, sid, url = layout(scenario)
    scenario.search.index_status = 503
    folder(client, base, sid, "ПР7")
    note(client, base, sid, "К занятию", text="ПР7 или ДЗ7; задания разного типа")
    wanted = note(client, base, sid, "К занятию", text="Практическая работа №7")
    [proposal] = available(client, url)
    assert proposal["material_ids"] == [wanted["id"]]
    assert "содержимом" in proposal["reason"]


def test_late_local_index_uses_only_current_revision_and_ready_material(scenario):
    client, _, base, sid, url = layout(scenario)
    folder(client, base, sid, "ЛР4")
    extracted = create(client, base, sid, title="Документ", filename="scan.pdf")
    unrelated = create(client, base, sid, title="Другой документ", filename="scan.pdf")
    assert available(client, url) == []
    w = UUID(base.rsplit("/", 1)[-1])
    ids = [UUID(extracted["id"]), UUID(unrelated["id"])]
    # Only use the isolated test database. If the Search schema has not been
    # migrated here yet, represent its read contract with a disposable fixture.
    with psycopg.connect(scenario.settings.documents_database_url, autocommit=True) as conn:
        has_index = conn.execute("SELECT to_regclass('search_index.fragments')").fetchone()[0]
        if not has_index:
            conn.execute("CREATE SCHEMA search_index")
            conn.execute(
                """
                CREATE TABLE search_index.fragments (
                  workspace_id uuid, material_id uuid, ordinal integer,
                  index_revision bigint, content text
                )
                """
            )
        try:
            extra_columns = ",terms,embedding" if has_index else ""
            extra_values = ",''::tsvector,%s::vector" if has_index else ""
            for id, revision in zip(ids, [0, -1]):
                args = (w, id, revision, "Отчёт: лабораторная работа №4")
                conn.execute(
                    "INSERT INTO search_index.fragments "
                    f"(workspace_id,material_id,ordinal,index_revision,content{extra_columns}) "
                    f"VALUES (%s,%s,1,%s,%s{extra_values})",
                    args + (("[" + "0," * 383 + "1]",) if has_index else ()),
                )
            assert available(client, url) == []
            conn.execute(
                "UPDATE materials SET status = 'ready' WHERE workspace_id = %s AND id = ANY(%s)",
                (w, ids),
            )
            [proposal] = available(client, url)
            assert proposal["material_ids"] == [extracted["id"]]
            assert "содержимом" in proposal["reason"]
        finally:
            if not has_index:
                conn.execute("DROP SCHEMA search_index CASCADE")
            else:
                conn.execute("DELETE FROM search_index.fragments WHERE workspace_id = %s", (w,))


def test_teacher_or_tag_repeated_in_title_is_not_a_topic(scenario):
    client, _, base, sid, url = layout(scenario)
    tag = client.post(base + "/tags", json={"name": "К сдаче завтра"}).json()["id"]
    for prefix in ("Отчёт", "Лекция"):
        note(client, base, sid, prefix + " Иван Иванов", text=prefix, author="Иван Иванов")
        note(client, base, sid, prefix + " К сдаче завтра", text=prefix, tag=tag)
    assert available(client, url) == []


def test_single_confirmed_material_keeps_number_for_custom_folder(scenario):
    client, _, base, sid, url = layout(scenario)
    a = note(client, base, sid, "Отчёт ЛР4")
    note(client, base, sid, "Методичка ЛР4")
    proposal, = available(client, url)
    result = client.post(url + "/" + proposal["id"], json={
        "action": "accept", "name": "Проектирование", "material_ids": [a["id"]]
    }).raise_for_status().json()
    new = note(client, base, sid, "Схема ЛР4")
    followup, = available(client, url)
    assert followup["folder_id"] == result["folder"]["id"]
    assert followup["material_ids"] == [new["id"]]
