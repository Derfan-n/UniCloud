"""Show the smart folders workflow against a disposable loopback Docker project."""

from contextlib import ExitStack
from os import environ
from uuid import uuid4

from acceptance import account, client, examples, local_base, wait_ready


def run(stack, origin):
    owner, source = account(stack, origin)
    friend, destination = account(stack, origin)
    guest = client(stack, origin)
    subject = owner.post(source + "/subjects", json={"name":"ИСИТ"}).raise_for_status().json()["id"]

    def upload(title, *, path=None, filename=None, note=None):
        data = {"subject_id":subject, "title":title}
        files = {"file": (filename, (examples / path).read_bytes())} if path else {"note_text":(None,note)}
        return owner.post(source + "/materials", data=data, files=files).raise_for_status().json()

    word = upload("Отчёт лабораторная №4", path="algorithms.docx", filename="Отчёт ЛР4.docx")
    pdf = upload("Методичка", path="signals.pdf", filename="Методичка ЛР4.pdf")
    note = upload("Заметки к лабе 4", note="Вопросы к защите")
    wait_ready(owner, source, [pdf["id"], word["id"], note["id"]])
    assert owner.get(source + "/folders").raise_for_status().json() == []
    recommendations = f"{source}/subjects/{subject}/organization"
    [proposal] = owner.get(recommendations).raise_for_status().json()
    assert proposal["name"] == "ЛР4" and set(proposal["material_ids"]) == {pdf["id"], word["id"], note["id"]}

    endpoint = recommendations + "/" + proposal["id"]
    choice = {"action":"accept", "name":"ЛР4 — Проектирование", "material_ids":[pdf["id"], word["id"]]}
    applied = owner.post(endpoint, json=choice).raise_for_status().json()
    assert applied["folder"]["material_count"] == 2
    assert owner.post(endpoint, json=choice).raise_for_status().json() == applied
    assert owner.get(note["open_url"]).raise_for_status().json()["folder_id"] is None
    assert owner.get(recommendations).raise_for_status().json() == []

    image = upload("Схема ЛР4", path="derivative.png", filename="Схема ЛР4.png")
    [followup] = owner.get(recommendations).raise_for_status().json()
    fid = applied["folder"]["id"]
    assert followup["folder_id"] == fid and followup["material_ids"] == [image["id"]]
    owner.post(recommendations + "/" + followup["id"], json={"action":"dismiss"}).raise_for_status()
    assert owner.get(recommendations).raise_for_status().json() == []
    print("PASS: suggestions, deselection, edited name, repeat without duplicate, existing folder and persistent dismissal")

    found = owner.get(source + "/search", params={"q":"ЛР4"}).raise_for_status().json()
    assert [row["id"] for row in found["folders"]] == [fid]
    assert pdf["id"] in {row["material_id"] for row in found["items"]}
    found = owner.get(source + "/search", params={"q":"преобразование Фурье"}).raise_for_status().json()["items"]
    assert next(row for row in found if row["material_id"] == pdf["id"])["page"] == 2
    print("PASS: folder and its named-independent content found, PDF page 2 preserved")

    folder_url = f"{source}/folders/{fid}"
    href = owner.post(folder_url + "/share-link").raise_for_status().json()["url"]
    url = "/api/share/" + href.rsplit("/", 1)[-1] + "/accept"
    for reader in (guest, friend):
        assert reader.post(url).raise_for_status().json()["folder_id"] == fid
        assert {m["id"] for m in reader.get(source + "/materials").raise_for_status().json()} == {pdf["id"], word["id"]}
        assert reader.get(note["open_url"]).status_code == 404
        assert reader.get(image["open_url"]).status_code == 404

    copied = {"source_workspace_id":source.rsplit("/", 1)[-1], "source_folder_id":fid}
    items = friend.post(destination + "/imports", json=copied).raise_for_status().json()["items"]
    assert {item["status"] for item in items} == {"imported"} and len(items) == 2
    assert {item["status"] for item in friend.post(destination + "/imports", json=copied).raise_for_status().json()["items"]} == {"already_exists"}
    [copied_folder] = friend.get(destination + "/folders").raise_for_status().json()
    assert copied_folder["name"] == applied["folder"]["name"] and copied_folder["material_count"] == 2

    owner.post(source + "/folders/move", json={
        "subject_id":subject, "request_id":str(uuid4()), "material_ids":[pdf["id"]],
        "expected_folders":{pdf["id"]:fid},
    }).raise_for_status()
    assert guest.get(pdf["open_url"]).status_code == 404
    assert guest.get(word["open_url"]).status_code == 200
    owner.delete(folder_url + "/share-link").raise_for_status()
    assert guest.post(url).status_code == 404
    owner.delete(folder_url).raise_for_status()
    assert owner.get(word["open_url"]).status_code == 200
    for item in items:
        original = {m["id"]:m for m in (pdf,word)}[item["source_material_id"]]
        own_copy = f"{destination}/materials/{item['material_id']}/file"
        assert friend.get(own_copy).raise_for_status().content == owner.get(original["open_url"]).raise_for_status().content
    print("PASS: guest confinement, folder import and dedup, live move, revoke, delete and independent copies")


if __name__ == "__main__":
    with ExitStack() as context:
        run(context, local_base(environ["TEST_URL"]))
