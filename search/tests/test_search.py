import os
from io import BytesIO
from pathlib import Path
from threading import Event
from time import monotonic, sleep
from uuid import uuid4

import psycopg
import pymupdf
import pytest
from docx import Document
from PIL import Image, ImageDraw, ImageFont

from search.app import indexing


FONT = os.environ.get(
    "TEST_FONT_PATH", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
)


def register(client):
    response = client.post(
        "/api/auth/register",
        json={
            "email": f"{uuid4()}@example.test",
            "password": "search test password",
        },
    )
    assert response.status_code == 201, response.text
    base = "/api/workspaces/" + response.json()["workspace_id"]
    subject = client.post(base + "/subjects", json={"name": "Теория сигналов"})
    assert subject.status_code == 201, subject.text
    return base, subject.json()["id"]


def workspace_id(base):
    return base.rsplit("/", 1)[-1]


def create_tag(client, base, name):
    response = client.post(base + "/tags", json={"name": name})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def create(
    client,
    base,
    subject_id,
    *,
    file=None,
    note=None,
    title="Учебный материал",
    author="Лычков",
    tag_id=None,
):
    data = {"subject_id": subject_id, "title": title}
    if author is not None:
        data["author"] = author
    if tag_id is not None:
        data["tag_id"] = tag_id
    response = client.post(
        base + "/materials",
        data=data,
        files={"file": file} if file else {"note_text": (None, note)},
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def card_status(client, base, material_id, target="ready"):
    deadline = monotonic() + 10
    while monotonic() < deadline:
        response = client.get(f"{base}/materials/{material_id}")
        assert response.status_code == 200, response.text
        card = response.json()
        if card["status"] == target:
            return card
        assert card["status"] != "failed", card
        sleep(0.05)
    pytest.fail(f"Material {material_id} did not reach {target!r}: {card}")


def public_search(client, base, query):
    result = client.get(base + "/search", params={"q": query})
    assert result.status_code == 200, result.text
    return result.json()["items"]


def internal_search(services, base, query):
    result = services.internal.post(
        "/internal/search",
        json={
            "workspace_id": workspace_id(base),
            "query": query,
        },
    )
    assert result.status_code == 200, result.text
    return result.json()["items"]


def index(services, base, material_id):
    return services.internal.post(
        "/internal/index",
        json={
            "workspace_id": workspace_id(base),
            "material_id": material_id,
        },
    )


def pdf(*pages):
    with pymupdf.open() as document:
        for content in pages:
            page = document.new_page()
            if isinstance(content, bytes):
                page.insert_image(page.rect, stream=content)
            else:
                page.insert_text(
                    (60, 90), content, fontname="deja", fontfile=FONT, fontsize=14
                )
        return document.tobytes()


def raster(text, kind="PNG"):
    image = Image.new("RGB", (1300, 340), "white")
    ImageDraw.Draw(image).text(
        (40, 100), text, fill="black", font=ImageFont.truetype(FONT, 58)
    )
    output = BytesIO()
    image.save(output, format=kind)
    return output.getvalue()


def test_pdf_page_and_metadata_only(services):
    owner = services.owner
    base, subject = register(owner)
    tag = create_tag(owner, base, "Лекция")
    material = create(
        owner,
        base,
        subject,
        title="Архив преобразований Фурье",
        tag_id=tag,
        file=(
            "lecture.pdf",
            pdf(
                "Введение. История курса",
                "Преобразование Фурье переводит сигнал в спектр",
            ),
        ),
    )
    assert card_status(owner, base, material)["tag_id"] == tag
    (hit,) = public_search(owner, base, "преобразование Фурье")
    assert hit["material_id"] == material and hit["page"] == 2
    assert "сигнал в спектр" in hit["snippet"]
    assert owner.get(hit["open_url"]).content.startswith(b"%PDF")
    for query in ("лекции Лычкова", "теория сигналов", "Архив"):
        (metadata,) = public_search(owner, base, query)
        assert metadata["material_id"] == material and metadata["page"] is None
        assert metadata["snippet"] is None


@pytest.mark.parametrize("kind", ["docx", "jpg", "png", "scan", "note"])
def test_content_formats(services, kind):
    owner = services.owner
    base, subject = register(owner)
    marker = "Голографическая интерферометрия"
    if kind == "docx":
        doc = Document()
        table = doc.add_table(rows=1, cols=1)
        nested = table.cell(0, 0).add_table(rows=1, cols=1)
        nested.cell(0, 0).text = marker
        output = BytesIO()
        doc.save(output)
        material = create(owner, base, subject, file=("course.docx", output.getvalue()))
    elif kind == "note":
        text = "Материалы курса и практические упражнения. " * 500 + marker
        material = create(owner, base, subject, note=text)
    elif kind == "scan":
        material = create(
            owner, base, subject, file=("scan.pdf", pdf("Введение", raster(marker)))
        )
    else:
        material = create(
            owner,
            base,
            subject,
            file=(
                f"photo.{kind}",
                raster(marker, "PNG" if kind == "png" else "JPEG"),
            ),
        )
    assert card_status(owner, base, material)["tag_id"] is None
    (hit,) = internal_search(services, base, marker)
    assert hit["material_id"] == material
    assert hit["page"] == (2 if kind == "scan" else None)
    assert marker.lower() in hit["snippet"].lower()


def test_metadata_patch_reindexes_and_clears_optional_fields(services):
    owner = services.owner
    base, subject = register(owner)
    new_subject = owner.post(base + "/subjects", json={"name": "Квантовая оптика"})
    assert new_subject.status_code == 201, new_subject.text
    new_subject_id = new_subject.json()["id"]
    original_tag = create_tag(owner, base, "Черновые наблюдения")
    new_tag = create_tag(owner, base, "Лабораторный отчёт")
    note = "Дифракция электронов подтверждает волновые свойства частиц"
    material = create(owner, base, subject, note=note, tag_id=original_tag, author=None)
    card_status(owner, base, material)
    card_path = f"{base}/materials/{material}"

    updated_fields = {
        "title": "Файлы эксперимента",
        "author": "Петров",
        "subject_id": new_subject_id,
        "tag_id": new_tag,
    }
    updated = owner.patch(card_path, json=updated_fields)
    assert updated.status_code == 200, updated.text
    card = card_status(owner, base, material)
    assert {field: card[field] for field in updated_fields} == updated_fields
    for query in (
        "Файлы эксперимента",
        "Петрова",
        "Квантовая оптика",
        "Лабораторный отчёт",
    ):
        (hit,) = internal_search(services, base, query)
        assert hit == {"material_id": material, "page": None, "snippet": None}

    cleared = owner.patch(card_path, json={"author": None, "tag_id": None})
    assert cleared.status_code == 200, cleared.text
    card = card_status(owner, base, material)
    assert card["author"] is None and card["tag_id"] is None
    (hit,) = internal_search(services, base, "Дифракция электронов")
    assert hit == {"material_id": material, "page": None, "snippet": note}
    with psycopg.connect(services.settings.documents_database_url) as conn:
        indexed = conn.execute(
            """
            SELECT terms @@ websearch_to_tsquery('search_index.study', 'Петров'),
                   terms @@ websearch_to_tsquery('search_index.study', 'лабораторный'),
                   terms @@ websearch_to_tsquery('search_index.study', 'черновые')
            FROM search_index.fragments
            WHERE workspace_id = %s AND material_id = %s AND ordinal = 0
            """,
            (workspace_id(base), material),
        ).fetchone()
    assert indexed == (False, False, False)


def test_ocr_unavailable_still_indexes_metadata(services, monkeypatch):
    def missing_ocr(*args, **kwargs):
        raise FileNotFoundError("tesseract")

    monkeypatch.setattr("search.app.extract.subprocess.run", missing_ocr)
    owner = services.owner
    base, subject = register(owner)
    material = create(
        owner,
        base,
        subject,
        title="Редкая фотокарточка",
        file=("blank.png", raster("")),
    )
    card_status(owner, base, material)
    (hit,) = internal_search(services, base, "редкая фотокарточка")
    assert hit == {"material_id": material, "page": None, "snippet": None}


def test_reindex_replaces_fragments_and_can_retry_failure(services):
    owner = services.owner
    base, subject = register(owner)
    material = create(
        owner,
        base,
        subject,
        file=("old.pdf", pdf("Электрофорез", "Звёздный параллакс")),
    )
    card_status(owner, base, material)
    assert internal_search(services, base, "Звездный параллакс")[0]["page"] == 2
    original = services.settings.storage_root / workspace_id(base) / f"{material}.pdf"
    original.write_bytes(b"%PDF-1.7\ninvalid")
    assert index(services, base, material).status_code == 202
    card_status(owner, base, material, target="failed")
    assert internal_search(services, base, "Звездный параллакс") == []

    original.write_bytes(pdf("Обратная кинематика"))
    assert index(services, base, material).status_code == 202
    card_status(owner, base, material)
    assert internal_search(services, base, "Звездный параллакс") == []
    assert internal_search(services, base, "Обратная кинематика")[0]["page"] == 1
    with psycopg.connect(services.settings.documents_database_url) as conn:
        rows = conn.execute(
            "SELECT ordinal, page FROM search_index.fragments WHERE material_id = %s ORDER BY ordinal",
            (material,),
        ).fetchall()
    assert rows == [(0, None), (1, 1)]


def test_import_rename_and_workspace_isolation(services, monkeypatch):
    owner, friend = services.owner, services.friend
    source, source_subject = register(owner)
    destination, destination_subject = register(friend)
    lecture = create(
        owner,
        source,
        source_subject,
        title="Первичный конспект",
        file=(
            "original.pdf",
            pdf("Магнитогидродинамика описывает движение проводящей жидкости"),
        ),
    )
    original = card_status(owner, source, lecture)
    assert original["is_imported"] is False and original["tag_id"] is None
    share = owner.post(source + "/share-link").json()["url"].rsplit("/", 1)[-1]
    assert friend.post(f"/api/share/{share}/accept").status_code == 200
    imported = friend.post(
        destination + "/imports",
        json={
            "source_workspace_id": workspace_id(source),
            "items": [{"material_id": lecture}],
        },
    )
    assert imported.status_code == 200, imported.text
    copy = imported.json()["items"][0]["material_id"]
    assert copy != lecture
    imported_card = card_status(friend, destination, copy)
    assert imported_card["is_imported"] is True
    assert imported_card["tag_id"] is None
    assert imported_card["title"] == original["title"]
    assert imported_card["author"] == original["author"]
    assert imported_card["subject_id"] == destination_subject

    before_build, continue_build = Event(), Event()
    build = indexing.build_fragments

    def pause_old_job(job, *args):
        if (
            str(job["material_id"]) == copy
            and job["title"] == "Промежуточный заголовок"
        ):
            before_build.set()
            assert continue_build.wait(10)
        return build(job, *args)

    monkeypatch.setattr(indexing, "build_fragments", pause_old_job)
    card_path = f"{destination}/materials/{copy}"
    try:
        assert (
            friend.patch(
                card_path, json={"title": "Промежуточный заголовок"}
            ).status_code
            == 200
        )
        assert before_build.wait(5)
        renamed = friend.patch(card_path, json={"title": "Подготовка к коллоквиуму"})
        assert renamed.status_code == 200, renamed.text
    finally:
        continue_build.set()
    card_status(friend, destination, copy)
    (match,) = public_search(friend, destination, "Подготовка к коллоквиуму")
    assert match["material_id"] == copy and match["page"] is None
    assert match["title"] == "Подготовка к коллоквиуму"
    assert public_search(friend, destination, "Промежуточный заголовок") == []
    assert public_search(owner, source, "Подготовка к коллоквиуму") == []
    assert (
        public_search(owner, source, "Первичный конспект")[0]["material_id"] == lecture
    )
    for base, expected in ((source, lecture), (destination, copy)):
        (match,) = internal_search(services, base, "Магнитогидродинамика")
        assert match["material_id"] == expected and match["page"] == 1
    assert index(services, source, copy).status_code == 404
    assert owner.delete(source + "/share-link").status_code == 204
    assert friend.get(card_path + "/file").status_code == 200
    assert (
        friend.get(source + "/search", params={"q": "Магнитогидродинамика"}).status_code
        == 404
    )


def test_semantic_only_retrieval_and_isolation(services):
    owner, friend = services.owner, services.friend
    base, subject = register(owner)
    foreign, _ = register(friend)
    material = create(
        owner,
        base,
        subject,
        note=(
            "Времена года сменяются из-за наклона земной оси и движения Земли вокруг Солнца. "
            "Наклон меняет угол падения солнечных лучей и длительность дня."
        ),
    )
    card_status(owner, base, material)
    query = "Причины смены сезонов на нашей планете"
    with psycopg.connect(services.settings.documents_database_url) as conn:
        assert not conn.execute(
            """SELECT 1 FROM search_index.fragments WHERE material_id = %s
            AND terms @@ websearch_to_tsquery('search_index.study', %s)""",
            (material, query),
        ).fetchone()
    (match,) = internal_search(services, base, query)
    assert match["material_id"] == material and match["page"] is None
    assert "наклона земной оси" in match["snippet"]
    assert internal_search(services, foreign, query) == []
    assert internal_search(services, base, "  ") == []


def test_surname_inflection_with_other_materials(services):
    owner = services.owner
    base, subject = register(owner)
    tag = create_tag(owner, base, "Лекция")
    lecture = create(
        owner, base, subject, title="Из чего состоит звук?", note="Музыка", tag_id=tag
    )
    other = create(
        owner,
        base,
        subject,
        title="Лекции по оптике",
        note="Лучи и линзы",
        author="В. Н. Петров",
        tag_id=tag,
    )
    for item in (lecture, other):
        card_status(owner, base, item)
    for name, expected in (("Лычкова", lecture), ("Петрова", other), ("Петров", other)):
        hits = public_search(owner, base, "лекции " + name)
        assert [hit["material_id"] for hit in hits] == [expected]


@pytest.mark.parametrize(
    ("question", "expected_page"),
    [
        ("Как узнать, из каких колебаний складывается сигнал?", 2),
        ("Какие частоты составляют звуковой сигнал?", 2),
        ("Как микрофон записывает звуки?", 1),
        ("Как меняется звук от амплитуды?", 1),
    ],
)
def test_pdf_prose_routes_paraphrases_to_relevant_pages(services, question, expected_page):
    owner = services.owner
    base, subject = register(owner)
    path = Path(__file__).resolve().parents[2] / "examples" / "signals.pdf"
    mid = create(owner, base, subject, file=(path.name, path.read_bytes()))
    card_status(owner, base, mid)
    hit = next(h for h in public_search(owner, base, question) if h["material_id"] == mid)
    assert hit["page"] == expected_page
    scenarios = hit.get("pages", [hit["page"]])
    assert len(set(scenarios)) == len(scenarios)
    assert scenarios[0] == expected_page


def test_formula_only_photo_searches_by_metadata(services):
    from ocr_samples import FORMULA_ONLY, handwritten

    owner = services.owner
    base, subject = register(owner)
    original = handwritten(FORMULA_ONLY)
    mid = create(
        owner, base, subject, title="Лист формул по алгебре",
        file=("formulas.png", original),
    )
    card_status(owner, base, mid)
    (hit,) = public_search(owner, base, "лист формул по алгебре")
    assert hit["material_id"] == mid
    assert owner.get(hit["open_url"]).content == original


def test_pdf_refresh_migration_keeps_current_index_and_pending_job(services):
    from pathlib import Path
    from psycopg.rows import dict_row

    owner = services.owner
    base, subject = register(owner)
    pdf_id = create(owner, base, subject, file=("ready.pdf", pdf("Старая лекция о звуке")))
    name = "сохраняемая заметка"
    note_id = create(owner, base, subject, note=name)
    for mid in (pdf_id, note_id):
        card_status(owner, base, mid)
    migration = Path(indexing.__file__).resolve().parents[1] / "migrations/002_pdf_prose_revision.sql"
    with psycopg.connect(services.settings.documents_database_url, row_factory=dict_row) as conn:
        with conn.transaction(force_rollback=True):
            conn.execute(migration.read_text())
            state_sql = """
                SELECT m.status, f.material_id AS fragment, j.generation
                FROM public.materials m
                JOIN search_index.fragments f ON f.workspace_id=m.workspace_id
                 AND f.material_id=m.id AND f.ordinal=0
                LEFT JOIN search_index.jobs j ON j.workspace_id=m.workspace_id AND j.material_id=m.id
                WHERE m.workspace_id=%s AND m.id=%s
            """
            pdf_state = conn.execute(state_sql, (workspace_id(base), pdf_id)).fetchone()
            assert pdf_state["status"] == "ready" and str(pdf_state["fragment"]) == pdf_id
            assert pdf_state["generation"]
            note_state = conn.execute(state_sql, (workspace_id(base), note_id)).fetchone()
            assert note_state["status"] == "ready" and note_state["generation"] is None
            conn.execute(migration.read_text())
            assert conn.execute(state_sql, (workspace_id(base), pdf_id)).fetchone() == pdf_state


def test_failed_pdf_refresh_preserves_fragments_and_search_status(services):
    from psycopg.rows import dict_row

    owner = services.owner
    base, subject = register(owner)
    pid = create(owner, base, subject, file=("ready.pdf", pdf("Старая лекция о звуке")))
    card_status(owner, base, pid)
    with psycopg.connect(services.settings.documents_database_url, row_factory=dict_row) as conn:
        with conn.transaction(force_rollback=True):
            key = (workspace_id(base), pid)
            (row,) = conn.execute(
                """INSERT INTO search_index.jobs (workspace_id, material_id, index_revision, generation)
                   SELECT workspace_id, id, index_revision, %s FROM public.materials
                   WHERE workspace_id=%s AND id=%s RETURNING *""",
                (uuid4(), *key),
            ).fetchall()
            indexing.finish(conn, row, None)
            assert conn.execute(
                "SELECT status FROM public.materials WHERE workspace_id=%s AND id=%s", key
            ).fetchone()["status"] == "ready"
            assert conn.execute(
                """SELECT content FROM search_index.fragments WHERE workspace_id=%s
                   AND material_id=%s AND ordinal > 0""", key
            ).fetchone()["content"] == "Старая лекция о звуке"
            assert conn.execute(
                "SELECT 1 FROM search_index.jobs WHERE workspace_id=%s AND material_id=%s", key
            ).fetchone() is None


def test_real_folder_search_revalidates_current_membership_and_content(services):
    owner = services.owner
    base, subject = register(owner)
    folder = owner.post(
        base + "/folders", json={"subject_id": subject, "name": "ЛР4"}
    ).raise_for_status().json()
    path = Path(__file__).resolve().parents[2] / "examples" / "signals.pdf"
    material = create(owner, base, subject, title="Методичка", file=(path.name, path.read_bytes()))
    card_status(owner, base, material)
    root = f"{base}/materials/{material}"
    owner.patch(root, json={"folder_id": folder["id"]}).raise_for_status()
    found = owner.get(base + "/search", params={"q":"ЛР4"}).raise_for_status().json()
    assert [f["id"] for f in found["folders"]] == [folder["id"]]
    assert material in {hit["material_id"] for hit in found["items"]}
    hit = next(h for h in public_search(owner, base, "преобразование Фурье") if h["material_id"] == material)
    assert hit["page"] == 2 and hit["folder_id"] == folder["id"]
    owner.delete(f"{base}/folders/{folder['id']}").raise_for_status()
    found = owner.get(base + "/search", params={"q":"ЛР4"}).raise_for_status().json()
    assert found["folders"] == []
    hit = next(h for h in public_search(owner, base, "преобразование Фурье") if h["material_id"] == material)
    assert hit["page"] == 2 and hit["folder_id"] is None


def test_real_scoped_search_keeps_ranking_within_visible_folder(services):
    from fastapi.testclient import TestClient

    owner = services.owner
    base, subject = register(owner)
    fid = owner.post(base + "/folders", json={"subject_id":subject,"name":"Схемы"}).raise_for_status().json()["id"]
    shared = create(owner, base, subject, note="Синхротрон и магнитное поле", title="Синхротрон")
    hidden = create(owner, base, subject, note="Настройка компенсатора синхротрона", title="Синхротрон: настройка")
    for item in (shared, hidden):
        card_status(owner, base, item)
    assert {h["material_id"] for h in public_search(owner, base, "Синхротрон")} == {shared, hidden}
    owner.patch(f"{base}/materials/{shared}", json={"folder_id":fid}).raise_for_status()
    href = owner.post(f"{base}/folders/{fid}/share-link").raise_for_status().json()["url"]
    token = href.rsplit("/", 1)[-1]
    guest = TestClient(owner.app)
    guest.post(f"/api/share/{token}/accept").raise_for_status()
    assert {h["material_id"] for h in public_search(guest, base, "Синхротрон")} == {shared}
    owner.patch(f"{base}/materials/{shared}", json={"folder_id":None}).raise_for_status()
    assert public_search(guest, base, "Синхротрон") == []
    assert guest.get(f"{base}/materials/{hidden}").status_code == 404
    guest.close()
