"""Run against the isolated local demo using httpx. Creates only synthetic data."""

import os
from pathlib import Path
import secrets
from time import monotonic, sleep
from urllib.parse import urlparse
import httpx

base = os.environ.get("TEST_URL", "http://127.0.0.1:5180")
examples = Path(__file__).resolve().parents[1] / "examples"


def account():
    browser = httpx.Client(
        base_url=base, timeout=30, headers={"Origin": base}, trust_env=False
    )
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


def run():
    owner, a = account()
    friend, b = account()
    materials = {}
    for filename, subject, title, tag, query in [
        (
            "optics.jpg",
            "Физика",
            "Геометрическая оптика",
            "lab-prep",
            "закон преломления света",
        ),
        ("algorithms.docx", "Алгоритмы", "Практикум", "seminar", "сортировка слиянием"),
        (
            "derivative.png",
            "Высшая математика",
            "Правила дифференцирования",
            "seminar",
            "производная произведения",
        ),
        ("", "Теория вероятностей", "Формула Байеса", "notes", "условная вероятность"),
        (
            "signals.pdf",
            "Сигналы и системы",
            "Из чего состоит звук?",
            "lecture",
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
            "tag_id": tag,
            "author": "А. В. Лычков" if tag == "lecture" else "",
        }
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
    deadline = monotonic() + 80
    while True:
        rows = owner.get(a + "/materials").raise_for_status().json()
        if all(r["status"] == "ready" for r in rows):
            break
        assert monotonic() < deadline, [(r["title"], r["status"]) for r in rows]
        sleep(0.4)
    for query, m in materials.items():
        result = search(owner, a, query)
        hit = next((x for x in result if x["material_id"] == m["id"]), None)
        print(query, hit and hit["page"], bool(hit))
        assert hit and (
            hit["page"] == 2 if m["file_type"] == "pdf" else hit["page"] is None
        )
    pdf = materials["преобразование Фурье"]
    assert search(owner, a, "лекции Лычкова")[0]["material_id"] == pdf["id"]
    assert friend.get(a + "/search?q=lecture").status_code == 404
    assert friend.get(pdf["open_url"]).status_code == 404
    assert not search(friend, b, "преобразование Фурье")
    link = owner.post(a + "/share-link").raise_for_status().json()["url"]
    assert urlparse(link).netloc == urlparse(base).netloc
    token = link.split("/")[-1]
    friend.post("/api/share/" + token + "/accept").raise_for_status()
    assert search(friend, a, "преобразование Фурье")[0]["page"] == 2
    assert friend.post(a + "/subjects", json={"name": "No access"}).status_code == 403
    assert (
        friend.get(pdf["open_url"]).content == (examples / "signals.pdf").read_bytes()
    )
    print("OK", link)


if __name__ == "__main__":
    run()
