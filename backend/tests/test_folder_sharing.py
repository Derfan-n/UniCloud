from test_api import PDF, create, register, subject


def folder(owner, base, subject_id, name):
    return owner.post(
        f"{base}/folders", json={"subject_id": subject_id, "name": name}
    ).raise_for_status().json()


def share_path(owner, base, folder_id=None):
    target = f"{base}/folders/{folder_id}" if folder_id is not None else base
    share = owner.post(f"{target}/share-link").raise_for_status().json()["url"]
    return f"/api/share/{share.rsplit('/', 1)[-1]}/accept"


def place(owner, base, material_id, folder_id):
    return owner.patch(
        f"{base}/materials/{material_id}", json={"folder_id": folder_id}
    ).raise_for_status().json()


def item_ids(result):
    return [row["id"] for row in result.raise_for_status().json()]


def public_fixture(scenario):
    owner = scenario.owner
    _, source = register(owner)
    is_it = subject(owner, source, "ИСИТ")
    hidden_subject = subject(owner, source, "Другой предмет")
    visible = folder(owner, source, is_it, "ЛР4")
    adjacent = folder(owner, source, is_it, "ЛР5")
    seen_tag = owner.post(f"{source}/tags", json={"name": "отчёт"}).raise_for_status().json()
    hidden_tag = owner.post(f"{source}/tags", json={"name": "частный"}).raise_for_status().json()
    shown = create(owner, source, is_it, title="Методичка", tag_id=seen_tag["id"])
    other = create(
        owner, source, is_it, title="Соседний материал",
        content=PDF.replace(b"course", b"secret"), tag_id=hidden_tag["id"],
    )
    outside = create(owner, source, hidden_subject, title="Вне папки", note="Нет доступа")
    place(owner, source, shown["id"], visible["id"])
    place(owner, source, other["id"], adjacent["id"])
    return source, visible, adjacent, shown, other, outside, seen_tag


def test_folder_link_limits_all_read_views_and_preserves_pdf_page(scenario):
    owner, guest = scenario.owner, scenario.browser()
    source, visible, adjacent, shown, other, outside, seen_tag = public_fixture(scenario)
    assert guest.post(share_path(owner, source, visible["id"])).json() == {
        "workspace_id": source.rsplit("/", 1)[-1], "folder_id": visible["id"],
    }
    access = guest.get(source).raise_for_status().json()
    assert access["can_edit"] is False
    assert access["folder_id"] == visible["id"]
    assert item_ids(guest.get(f"{source}/subjects")) == [visible["subject_id"]]
    assert item_ids(guest.get(f"{source}/tags")) == [seen_tag["id"]]
    assert item_ids(guest.get(f"{source}/materials")) == [shown["id"]]
    assert guest.get(f"{source}/folders").json() == [visible | {"material_count": 1}]
    assert item_ids(guest.get(f"{source}/materials", params={"folder_id": adjacent["id"]})) == []
    assert guest.get(f"{source}/materials/{shown['id']}/file").content == PDF

    for material in [other, outside]:
        assert guest.get(f"{source}/materials/{material['id']}").status_code == 404
        assert guest.get(f"{source}/materials/{material['id']}/file").status_code == 404
    assert guest.patch(f"{source}/materials/{shown['id']}", json={"title": "Изменение"}).status_code == 403
    assert guest.delete(f"{source}/folders/{visible['id']}").status_code == 403
    assert guest.post(f"{source}/folders/{visible['id']}/share-link").status_code == 403

    scenario.search.matches = [
        {"material_id": other["id"], "page": 1, "snippet": other["title"]},
        {"material_id": shown["id"], "page": 2, "pages": [2, 1], "snippet": shown["title"]},
    ]
    hit = guest.get(f"{source}/search", params={"q": "Методичка"}).raise_for_status().json()
    assert [(row["material_id"], row["page"]) for row in hit["items"]] == [(shown["id"], 2)]
    assert other["title"] not in str(hit)


def test_folder_link_is_live_and_deleted_folder_url_never_reopens(scenario):
    owner, guest = scenario.owner, scenario.browser()
    source, visible, adjacent, shown, other, _, _ = public_fixture(scenario)
    path = share_path(owner, source, visible["id"])
    assert path == share_path(owner, source, visible["id"])
    guest.post(path).raise_for_status()
    place(owner, source, shown["id"], adjacent["id"])
    assert guest.get(f"{source}/materials/{shown['id']}/file").status_code == 404
    assert guest.get(f"{source}/materials").json() == []
    place(owner, source, other["id"], visible["id"])
    assert item_ids(guest.get(f"{source}/materials")) == [other["id"]]
    owner.delete(f"{source}/folders/{visible['id']}").raise_for_status()
    assert guest.get(source).status_code == guest.post(path).status_code == 404
    assert owner.get(f"{source}/materials/{other['id']}/file").status_code == 200
    replacement = folder(owner, source, visible["subject_id"], visible["name"])
    assert replacement["id"] != visible["id"]
    assert guest.post(path).status_code == 404


def test_revoking_one_link_preserves_other_links_and_accept_sets_current_scope(scenario):
    owner, guest, library_reader = scenario.owner, scenario.browser(), scenario.browser()
    source, visible, adjacent, shown, other, _, _ = public_fixture(scenario)
    folder_path = share_path(owner, source, visible["id"])
    other_path = share_path(owner, source, adjacent["id"])
    library_path = share_path(owner, source)
    for reader in [guest, library_reader]:
        reader.post(library_path).raise_for_status()
    assert len(guest.get(f"{source}/materials").json()) == 3
    guest.post(folder_path).raise_for_status()
    # Authenticating via the shared page must not turn a folder grant into a library grant.
    register(guest)
    assert item_ids(guest.get(f"{source}/materials")) == [shown["id"]]
    assert guest.get(source, params={"scope_folder_id": adjacent["id"]}).status_code == 404

    owner.delete(f"{source}/folders/{visible['id']}/share-link").raise_for_status()
    assert guest.get(source).status_code == guest.post(folder_path).status_code == 404
    assert len(library_reader.get(f"{source}/materials").json()) == 3

    guest.post(other_path).raise_for_status()
    assert item_ids(guest.get(f"{source}/materials")) == [other["id"]]
    owner.delete(f"{source}/share-link").raise_for_status()
    assert item_ids(guest.get(f"{source}/materials")) == [other["id"]]
    assert library_reader.get(source).status_code == 404
    assert share_path(owner, source, visible["id"]) != folder_path


def test_single_and_full_folder_import_keep_structure_and_recipient_changes(scenario):
    owner, recipient = scenario.owner, scenario.browser()
    source, visible, _, shown, _, _, _ = public_fixture(scenario)
    _, destination = register(recipient)
    note = create(owner, source, visible["subject_id"], title="Конспект", note="Уникальная запись", author=None)
    place(owner, source, note["id"], visible["id"])
    recipient.post(share_path(owner, source, visible["id"])).raise_for_status()
    endpoint = f"{destination}/imports"
    body = {"source_workspace_id": source.rsplit("/", 1)[-1]}

    single = recipient.post(endpoint, json=body | {"items": [{"material_id": shown["id"]}]})
    copied_file = single.raise_for_status().json()["items"][0]
    assert copied_file["status"] == "imported"
    target = recipient.get(f"{destination}/folders").raise_for_status().json()[0]
    assert (target["name"], target["material_count"]) == ("ЛР4", 1)
    target_subject = recipient.get(f"{destination}/subjects").raise_for_status().json()
    assert target_subject == [{"id": target["subject_id"], "name": "ИСИТ"}]
    file_url = f"{destination}/materials/{copied_file['material_id']}"
    result = recipient.get(file_url).raise_for_status().json()
    assert (result["title"], result["author"], result["folder_id"]) == (
        shown["title"], shown["author"], target["id"],
    )
    assert result["tag_id"] is not None
    recipient.patch(file_url, json={"title": "Моя правка", "folder_id": None}).raise_for_status()

    copied_folder = recipient.post(endpoint, json=body | {"source_folder_id": visible["id"]})
    copied_rows = copied_folder.raise_for_status().json()["items"]
    assert {row["status"] for row in copied_rows} == {"already_exists", "imported"}
    note_id = next(row["material_id"] for row in copied_rows if row["source_material_id"] == note["id"])
    note_copy = recipient.get(f"{destination}/materials/{note_id}").raise_for_status().json()
    assert (note_copy["tag_id"], note_copy["author"], note_copy["folder_id"]) == (None, None, target["id"])
    result = recipient.get(file_url).raise_for_status().json()
    assert (result["title"], result["folder_id"]) == ("Моя правка", None)

    assert {
        row["status"] for row in recipient.post(endpoint, json=body | {"source_folder_id": visible["id"]})
        .raise_for_status().json()["items"]
    } == {"already_exists"}
    assert recipient.get(f"{destination}/folders").json() == [target]
    owner.delete(f"{source}/folders/{visible['id']}/share-link").raise_for_status()
    owner.delete(f"{source}/materials/{shown['id']}").raise_for_status()
    assert recipient.get(f"{file_url}/file").content == PDF


def test_folder_import_validates_full_selection_before_copying(scenario):
    owner, recipient = scenario.owner, scenario.browser()
    source, visible, adjacent, shown, other, _, _ = public_fixture(scenario)
    _, destination = register(recipient)
    recipient.post(share_path(owner, source, visible["id"])).raise_for_status()
    endpoint = f"{destination}/imports"
    body = {"source_workspace_id": source.rsplit("/", 1)[-1]}
    assert recipient.post(endpoint, json=body | {"source_folder_id": adjacent["id"]}).status_code == 404
    selected = [{"material_id": shown["id"]}, {"material_id": other["id"]}]
    assert recipient.post(endpoint, json=body | {"items": selected}).status_code == 404
    assert recipient.get(f"{destination}/folders").json() == []
    assert recipient.get(f"{destination}/materials").json() == []


def test_folder_import_does_not_create_empty_folders_for_deduplicated_files(scenario):
    owner, recipient = scenario.owner, scenario.browser()
    source, visible, _, shown, _, _, _ = public_fixture(scenario)
    _, destination = register(recipient)
    own_subject = subject(recipient, destination, "Мой предмет")
    existing = create(recipient, destination, own_subject, title="Свой файл")
    recipient.post(share_path(owner, source, visible["id"])).raise_for_status()
    endpoint = f"{destination}/imports"
    body = {"source_workspace_id": source.rsplit("/", 1)[-1]}
    copied = recipient.post(endpoint, json=body | {"source_folder_id": visible["id"]}).raise_for_status().json()
    assert copied == {"items": [{
        "status": "already_exists",
        "source_material_id": shown["id"],
        "material_id": existing["id"],
    }]}
    assert recipient.get(f"{destination}/folders").json() == []
    assert item_ids(recipient.get(f"{destination}/subjects")) == [own_subject]

    empty = folder(owner, source, visible["subject_id"], "Пустая")
    recipient.post(share_path(owner, source, empty["id"])).raise_for_status()
    assert recipient.post(endpoint, json=body | {"source_folder_id": empty["id"]}).raise_for_status().json() == {"items": []}
    assert recipient.get(f"{destination}/folders").json() == []


def test_folder_import_storage_error_rolls_back_first_copy(scenario, monkeypatch):
    from app.files import FileWrites

    owner, recipient = scenario.owner, scenario.browser()
    source, visible, _, _, _, _, _ = public_fixture(scenario)
    _, destination = register(recipient)
    second = create(
        owner, source, visible["subject_id"], title="Второй файл",
        content=PDF.replace(b"course", b"second"),
    )
    place(owner, source, second["id"], visible["id"])
    recipient.post(share_path(owner, source, visible["id"])).raise_for_status()
    real_copy = FileWrites.copy
    copies = 0

    def fail_second(self, *args, **kwargs):
        nonlocal copies
        copies += 1
        if copies == 2:
            raise FileNotFoundError
        return real_copy(self, *args, **kwargs)

    monkeypatch.setattr(FileWrites, "copy", fail_second)
    destination_id = destination.rsplit("/", 1)[-1]
    result = recipient.post(f"{destination}/imports", json={
        "source_workspace_id": source.rsplit("/", 1)[-1],
        "source_folder_id": visible["id"],
    })

    assert result.status_code == 404 and copies == 2
    assert recipient.get(f"{destination}/folders").json() == []
    assert recipient.get(f"{destination}/subjects").json() == []
    assert recipient.get(f"{destination}/materials").json() == []
    assert not list((scenario.settings.storage_root / destination_id).glob("*"))


def test_import_avoids_published_destination_and_reuses_private_copy(scenario):
    owner, recipient, guest = scenario.owner, scenario.browser(), scenario.browser()
    source, visible, _, shown, _, _, _ = public_fixture(scenario)
    _, dest = register(recipient)
    sid = subject(recipient, dest, "ИСИТ")
    published = folder(recipient, dest, sid, "лр4")
    folder(recipient, dest, sid, "ЛР4 (копия)")
    guest.post(share_path(recipient, dest, published["id"])).raise_for_status()
    recipient.post(share_path(owner, source, visible["id"])).raise_for_status()
    data = {"source_workspace_id": source.rsplit("/", 1)[-1]}
    result = recipient.post(dest + "/imports", json=data | {
        "items": [{"material_id": shown["id"]}]
    }).raise_for_status().json()
    copied = result["items"][0]["material_id"]
    assert item_ids(guest.get(dest + "/materials")) == []
    assert guest.get(f"{dest}/materials/{copied}/file").status_code == 404
    new_note = create(owner, source, visible["subject_id"], note="Дополнение")
    place(owner, source, new_note["id"], visible["id"])
    payload = data | {"source_folder_id": visible["id"]}
    for _ in range(2):
        recipient.post(dest + "/imports", json=payload).raise_for_status()
    folders = recipient.get(dest + "/folders").raise_for_status().json()
    assert len(folders) == 3
    private, = [f for f in folders if f["material_count"]]
    assert (private["name"], private["material_count"]) == ("ЛР4 (копия 2)", 2)
    assert item_ids(guest.get(dest + "/materials")) == []
    guest.post(share_path(recipient, dest, private["id"])).raise_for_status()
    extra = create(owner, source, visible["subject_id"], note="Ещё один файл")
    place(owner, source, extra["id"], visible["id"])
    recipient.post(dest + "/imports", json=payload).raise_for_status()
    assert len(item_ids(guest.get(dest + "/materials"))) == 2
    assert len(item_ids(recipient.get(dest + "/materials"))) == 3


def test_stale_material_editor_cannot_overwrite_a_move(scenario):
    owner = scenario.owner
    _, base = register(owner)
    sid = subject(owner, base, "ИСИТ")
    other = subject(owner, base, "Другой предмет")
    dest = folder(owner, base, sid, "ЛР4")
    mid = create(owner, base, sid, note="Материал")["id"]
    url = f"{base}/materials/{mid}"
    initial = {"expected_folder_id": None, "expected_subject_id": sid}
    owner.patch(url, json=initial | {"folder_id": dest["id"]}).raise_for_status()
    assert owner.patch(url, json=initial | {"subject_id": other}).status_code == 409
    assert owner.get(url).json()["folder_id"] == dest["id"]
    owner.patch(url, json={"folder_id": None}).raise_for_status()
    owner.patch(url, json={"subject_id": other}).raise_for_status()
    assert owner.patch(url, json=initial | {"folder_id": dest["id"]}).status_code == 409
    assert owner.get(url).json()["subject_id"] == other
