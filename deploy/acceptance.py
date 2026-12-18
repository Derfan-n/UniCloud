"""Run against the isolated local demo using httpx. Creates only synthetic data."""

import argparse
from contextlib import ExitStack
import os
from pathlib import Path
import secrets
from time import monotonic, sleep
from urllib.parse import urlsplit

import httpx

DEFAULT_BASE = "http://127.0.0.1:5180"
PARAPHRASE = "Как узнать, из каких колебаний складывается сигнал?"
examples = Path(__file__).resolve().parents[1] / "examples"


def local_base(value):
    """Do not create acceptance-test accounts on a public deployment."""
    try:
        parts = urlsplit(value)
        valid = (
            parts.scheme == "http"
            and parts.hostname in {"127.0.0.1", "localhost", "::1"}
            and parts.username is None
            and parts.password is None
            and parts.path in ("", "/")
            and not parts.query
            and not parts.fragment
            and parts.port != 0
        )
    except ValueError:
        valid = False
    if not valid:
        raise ValueError("TEST_URL must be a loopback HTTP origin, e.g. " + DEFAULT_BASE)
    return value.rstrip("/")


def client(stack, base):
    return stack.enter_context(
        httpx.Client(
            base_url=base, timeout=30, headers={"Origin": base}, trust_env=False
        )
    )


def account(stack, base):
    browser = client(stack, base)
    email = secrets.token_hex(10) + "@example.test"
    result = browser.post(
        "/api/auth/register",
        json={"email": email, "password": secrets.token_urlsafe(24)},
    )
    result.raise_for_status()
    return browser, "/api/workspaces/" + result.json()["workspace_id"]


def search(client, path, text):
    return (
        client.get(path + "/search", params={"q": text})
        .raise_for_status()
        .json()["items"]
    )


def wait_ready(client, workspace, ids, timeout=80):
    deadline = monotonic() + timeout
    while True:
        rows = client.get(workspace + "/materials").raise_for_status().json()
        states = {row["id"]: row["status"] for row in rows if row["id"] in ids}
        if "failed" in states.values():
            raise AssertionError(f"Indexing failed: {states}")
        if states.keys() == set(ids) and all(state == "ready" for state in states.values()):
            return
        if monotonic() >= deadline:
            raise AssertionError(f"Indexing did not finish: {states}")
        sleep(0.4)


def run(stack, base, semantic, semantic_first=False):
    owner, a = account(stack, base)
    friend, b = account(stack, base)
    guest = client(stack, base)
    for browser, path in ((owner, a), (friend, b)):
        assert browser.get(path + "/tags").raise_for_status().json() == []
    lecture = owner.post(a + "/tags", json={"name": "Лекция"}).raise_for_status().json()
    materials = {}
    for filename, subject, title, tag, query in [
        (
            "optics.jpg",
            "Физика",
            "Геометрическая оптика",
            None,
            "закон преломления света",
        ),
        ("algorithms.docx", "Алгоритмы", "Практикум", None, "сортировка слиянием"),
        (
            "derivative.png",
            "Высшая математика",
            "Правила дифференцирования",
            None,
            "производная произведения",
        ),
        ("", "Теория вероятностей", "Формула Байеса", None, "условная вероятность"),
        (
            "signals.pdf",
            "Сигналы и системы",
            "Из чего состоит звук?",
            lecture["id"],
            "преобразование Фурье",
        ),
    ]:
        sid = (
            owner.post(a + "/subjects", json={"name": subject})
            .raise_for_status()
            .json()["id"]
        )
        data = {
            "subject_id": sid,
            "title": title,
            "author": "А. В. Лычков" if tag == lecture["id"] else "",
        }
        if tag:
            data["tag_id"] = tag
        files = (
            {"file": (filename, (examples / filename).read_bytes())}
            if filename
            else {
                "note_text": (
                    None,
                    "Условная вероятность события A при условии B равна P(A и B) / P(B), если P(B) больше нуля.",
                )
            }
        )
        m = (
            owner.post(a + "/materials", data=data, files=files)
            .raise_for_status()
            .json()
        )
        materials[query] = m
    wait_ready(owner, a, {m["id"] for m in materials.values()})
    for query, m in materials.items():
        result = search(owner, a, query)
        hit = next((x for x in result if x["material_id"] == m["id"]), None)
        print(query, hit and hit["page"], bool(hit))
        assert hit and (
            hit["page"] == 2 if m["file_type"] == "pdf" else hit["page"] is None
        )
    pdf = materials["преобразование Фурье"]
    assert search(owner, a, "лекции Лычкова")[0]["material_id"] == pdf["id"]
    if semantic or semantic_first:
        top = search(owner, a, PARAPHRASE)[:3]
        hit = next((h for h in top if h["material_id"] == pdf["id"]), None)
        assert hit and 2 in hit.get("pages", [hit["page"]]), (
            f"Paraphrase did not offer PDF page 2 among the first three page choices: {top}"
        )
        print(f"PASS: paraphrase offers PDF pages {hit.get('pages', [hit['page']])}")
        if semantic_first:
            assert hit["page"] == 2, f"Paraphrase opened page {hit['page']} instead of 2"

    assert friend.get(a + "/search?q=lecture").status_code == 404
    assert friend.get(pdf["open_url"]).status_code == 404
    assert not search(friend, b, "преобразование Фурье")
    link = owner.post(a + "/share-link").raise_for_status().json()["url"]
    share = urlsplit(link)
    assert (share.scheme, share.netloc) == (urlsplit(base).scheme, urlsplit(base).netloc)
    token = share.path.rsplit("/", 1)[-1]
    accept = "/api/share/" + token + "/accept"
    guest.post(accept).raise_for_status()
    friend.post(accept).raise_for_status()
    assert search(guest, a, "преобразование Фурье")[0]["page"] == 2
    assert guest.post(a + "/subjects", json={"name": "No access"}).status_code == 403
    original = (examples / "signals.pdf").read_bytes()
    assert guest.get(pdf["open_url"]).raise_for_status().content == original

    body = {
        "source_workspace_id": a.rsplit("/", 1)[-1],
        "items": [{"material_id": pdf["id"]}],
    }
    copied = friend.post(b + "/imports", json=body).raise_for_status().json()["items"][0]
    assert copied["status"] == "imported"
    copy_id = copied["material_id"]
    assert copy_id != pdf["id"]
    duplicate = friend.post(b + "/imports", json=body).raise_for_status().json()["items"][0]
    assert (duplicate["material_id"], duplicate["status"]) == (copy_id, "already_exists")
    rows = friend.get(b + "/materials").raise_for_status().json()
    assert [row["id"] for row in rows] == [copy_id]

    copy_path = b + "/materials/" + copy_id
    new_title = "Гармонический разбор"
    assert rows[0]["is_imported"] and rows[0]["title"] == pdf["title"]
    assert rows[0]["author"] == pdf["author"]
    assert friend.get(b + "/tags").raise_for_status().json() == [
        {"id": rows[0]["tag_id"], "name": lecture["name"]}
    ]
    assert friend.get(b + "/subjects").raise_for_status().json() == [
        {"id": rows[0]["subject_id"], "name": "Сигналы и системы"}
    ]
    dst = friend.post(b + "/subjects", json={"name": "Копии"}).raise_for_status().json()["id"]
    changes = {"title": new_title, "author": None, "subject_id": dst, "tag_id": None}
    edited = friend.patch(copy_path, json=changes).raise_for_status().json()
    assert all(edited[key] == value for key, value in changes.items())
    wait_ready(friend, b, {copy_id})
    assert search(friend, b, new_title)[0]["material_id"] == copy_id
    source = owner.get(a + "/materials/" + pdf["id"]).raise_for_status().json()
    assert all(source[key] == pdf[key] for key in changes)
    assert not source["is_imported"]
    print("PASS: optional personal tags, original metadata, independent edits")

    owner.delete(a + "/share-link").raise_for_status()
    assert guest.post(accept).status_code == 404
    assert guest.get(pdf["open_url"]).status_code == 404
    assert friend.post(b + "/imports", json=body).status_code == 404
    assert friend.get(copy_path + "/file").raise_for_status().content == original
    owner.delete(a + "/materials/" + pdf["id"]).raise_for_status()
    assert owner.get(pdf["open_url"]).status_code == 404
    assert friend.get(copy_path + "/file").raise_for_status().content == original
    print("PASS: five materials, guest access, copy, deduplication, rename, revocation and deletion")



def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--semantic", action="store_true", help="also check a paraphrased query")
    parser.add_argument("--semantic-first", action="store_true", help="also require page 2 as the first page")
    args = parser.parse_args()
    try:
        base = local_base(os.environ.get("TEST_URL", DEFAULT_BASE))
    except ValueError as exc:
        parser.error(str(exc))
    with ExitStack() as stack:
        run(stack, base, args.semantic, args.semantic_first)


if __name__ == "__main__":
    main()
