"""Per-owner suggestions; inference is advisory and never moves materials implicitly."""

import hashlib
import json
import re
import unicodedata
from collections import Counter, defaultdict
from dataclasses import dataclass
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter
from fastapi.encoders import jsonable_encoder
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field

from .access import Services
from .errors import error
from .folders import Name, Owners, get_folder, insert_folder, serialize_creates
from .materials import get_subject


router = APIRouter(prefix="/api/workspaces/{workspace_id}", dependencies=Owners)
# Preserve the actual spelling and separators for the preferred folder naming style.
NUMBERED = re.compile(
    r"(?<!\w)(?P<prefix>(?:"
    r"(?P<lab>лабораторн(?:ая|ой|ую|ые|ых)(?:\s+работ(?:а|ы|е|у|ам|ах)?)?|"
    r"лаб(?:а|е|у|ы|ой)|лр|lab(?:oratory)?(?:\s+work)?)|"
    r"(?P<practice>практическ(?:ая|ой|ую|ое|ом|ому|ие|их)(?:\s+(?:работ(?:а|ы|е|у|ам|ах)?|заняти(?:е|я|ю|и)))?|"
    r"практик(?:а|и|е|у)|пр|пз|practice(?:\s+work)?)|"
    r"(?P<home>домашн(?:яя|ей|юю|ее|ие|их)(?:\s+(?:работ(?:а|ы|е|у|ам|ах)?|задани(?:е|я|ю|и)))?|"
    r"домашк(?:а|и|е|у)|дз|др|homework|hw)"
    r")\s*(?:№\s*|[-\u2010-\u2014#]\s*)?)"
    r"(?P<number>[0-9]{1,4})(?!\w|[.,][0-9])",
    re.IGNORECASE,
)
DEFAULT_STYLE = {"lab": "ЛР", "practice": "ПР", "home": "ДЗ"}
WORK_TYPES = tuple(DEFAULT_STYLE)
STOP_WORDS = set(
    """
    автор вариант версии версия введение вопросы документ задание задачи задача
    заметка заметки заключение итог конспект лаба лабораторная лекция материал
    методика методичка методические образец объяснение описание основы отчет
    отчеты пример практическая приложение проект работа раздел решение
    рекомендации рукопись семинар скан список справка схема теория тест тесты
    файл файлы черновик экзамен исит
    docx excel homework jpeg lecture notes pdf png report scan word
    """.split()
)
TOPIC_WORD = re.compile(r"[^\W\d_]{3,}", re.UNICODE)


@dataclass(frozen=True)
class Evidence:
    key: str
    label: str
    reason: str


@dataclass(frozen=True)
class Proposal:
    id: str
    key: str
    folder_id: UUID | None
    name: str
    reason: str
    material_ids: list[UUID]

    def card(self, snoozed: bool = False) -> dict:
        return {
            "id": self.id,
            "folder_id": self.folder_id,
            "name": self.name,
            "reason": self.reason,
            "material_ids": self.material_ids,
            "snoozed": snoozed,
        }


class DecisionBody(BaseModel):
    action: Literal["accept", "dismiss", "snooze"]
    name: Name | None = None
    material_ids: Annotated[list[UUID], Field(max_length=1000)] | None = None


def normalize(value: str) -> str:
    # NFKC converts № to No, so protect the mark before normalizing.
    return unicodedata.normalize("NFKC", value.replace("№", "\ue000")).replace(
        "\ue000", "№"
    ).replace("_", " ")


def numbered(value: str) -> dict[str, str]:
    result = {}
    for match in NUMBERED.finditer(normalize(value)):
        number = int(match["number"])
        if number:
            kind = next(kind for kind in WORK_TYPES if match[kind] is not None)
            result.setdefault(f"{kind}:{number}", match["prefix"])
    return result


def theme(value: str) -> tuple[str, str] | None:
    words = {}
    for match in TOPIC_WORD.finditer(normalize(value)):
        word = match[0]
        key = word.casefold().replace("ё", "е")
        if key not in STOP_WORDS:
            words.setdefault(key, word)
    # Exact multi-word signatures, not fuzzy matches on generic labels or tags.
    if not 2 <= len(words) <= 6:
        return None
    label = " ".join(words.values())
    label = label[:1].upper() + label[1:]
    return ":".join(sorted(words)), label


def extract_evidence(row: dict) -> Evidence | None:
    title = row["title"]
    filename = row.get("original_filename") or ""
    metadata = numbered(title) | numbered(filename)
    if len(metadata) > 1:
        return None
    text = "\n".join(filter(None, (row.get("note_text"), row.get("extracted"))))
    mentions = numbered(text[:5000])
    if metadata:
        if len(mentions) == 1 and mentions.keys() != metadata.keys():
            return None
        return Evidence(next(iter(metadata)), "", "В названии совпадают тип и номер работы")

    if len(mentions) > 1:
        return None
    if mentions:
        return Evidence(
            next(iter(mentions)), "", "В содержимом совпадают тип и номер работы"
        )
    signature = theme(title)
    # A teacher or tag repeated in the title isn't a separate topic.
    if signature and any(
        (other := theme(label)) and signature[0] == other[0]
        for label in (row.get("author"), row.get("tag_name")) if label
    ):
        return None
    if signature:
        key, label = signature
        return Evidence("theme:" + key, label, "В названиях совпадает конкретная тема")
    return None


def folder_evidence(name: str) -> str | None:
    mentions = numbered(name)
    if len(mentions) == 1:
        return next(iter(mentions))
    if not mentions and (signature := theme(name)):
        return "theme:" + signature[0]
    return None


def numbered_contents(rows: list[dict], confirmed: set[tuple[str, str]]) -> dict[UUID, str]:
    verified = set()
    counts: dict[UUID, Counter[str]] = defaultdict(Counter)
    for row in rows:
        keys = numbered(row["title"]) | numbered(row["original_filename"] or "")
        if keys and (str(row["folder_id"]), str(row["id"])) in confirmed:
            verified.add(row["folder_id"])
        for key in keys:
            counts[row["folder_id"]][key] += 1
    return {
        folder_id: next(iter(seen))
        for folder_id, seen in counts.items()
        if len(seen) == 1 and (folder_id in verified or sum(seen.values()) >= 2)
    }


def format_name(key: str, folders: list[dict], fallback: str) -> str:
    kind, number = key.split(":", 1)
    if kind == "theme":
        return fallback
    styles = Counter()
    for folder in folders:
        mentions = numbered(folder["name"])
        if len(mentions) == 1:
            found, style = next(iter(mentions.items()))
            if found.split(":")[0] == kind:
                styles[style] += 1
    # Ties prefer the canonical format, rather than copying an outlier.
    if styles:
        style, count = styles.most_common(1)[0]
        if list(styles.values()).count(count) == 1:
            return f"{style}{number}"
    return DEFAULT_STYLE[kind] + number


def fingerprint(values: list) -> str:
    return hashlib.sha256(
        json.dumps(values, ensure_ascii=False, separators=(",", ":"), default=str).encode()
    ).hexdigest()


def infer(
    subject_id: UUID,
    folders: list[dict],
    materials: list[dict],
    exclusions: set[tuple[UUID, str]],
    aliases: dict[UUID, str],
) -> list[Proposal]:
    destinations = defaultdict(list)
    for folder in folders:
        if key := folder_evidence(folder["name"]):
            destinations[key].append(folder)
        if alias := aliases.get(folder["id"]):
            destinations[alias].append(folder)

    candidates = defaultdict(list)
    for material in materials:
        evidence = extract_evidence(material)
        if evidence and (material["id"], evidence.key) not in exclusions:
            candidates[evidence.key].append((material["id"], evidence))

    proposals = []
    for key, group in candidates.items():
        targets = destinations[key]
        if len(targets) > 1 or (not targets and len(group) < 2):
            continue
        # An existing folder has one proposal per material so a skipped upload
        # does not suppress suggestions for all later uploads to that folder.
        subsets = [[candidate] for candidate in group] if targets else [group]
        folder = targets[0] if targets else None
        folder_id = folder["id"] if folder else None
        for subset in subsets:
            ids = sorted(material_id for material_id, _ in subset)
            name = (
                folder["name"] if folder else format_name(key, folders, subset[0][1].label)
            )
            reason = subset[0][1].reason
            if len({item.reason for _, item in subset}) > 1:
                reason = "В названиях и содержимом совпадают тип и номер работы"
            proposal_id = fingerprint([subject_id, key, folder_id, ids])
            proposals.append(Proposal(proposal_id, key, folder_id, name, reason, ids))
    return sorted(proposals, key=lambda prop: (prop.name.casefold(), prop.id))


def load_proposals(conn, workspace_id: UUID, subject_id: UUID) -> list[Proposal]:
    folders = conn.execute(
        "SELECT id, name FROM folders WHERE workspace_id = %s AND subject_id = %s",
        (workspace_id, subject_id),
    ).fetchall()
    unnamed = [folder["id"] for folder in folders if not numbered(folder["name"])]
    aliases = {}
    if unnamed:
        confirmed = {
            (decision["result"]["folder"]["id"], mid)
            for decision in conn.execute(
                """SELECT result FROM folder_proposal_decisions
                   WHERE workspace_id = %s AND subject_id = %s AND status = 'accepted'""",
                (workspace_id, subject_id),
            )
            for mid in decision["result"]["material_ids"]
        }
        aliases = numbered_contents(conn.execute(
            """
            SELECT id, folder_id, title, original_filename FROM materials
            WHERE workspace_id = %s AND subject_id = %s AND folder_id = ANY(%s)
            """,
            (workspace_id, subject_id, unnamed),
        ).fetchall(), confirmed)
    # Search is optional. Do not fetch through the Search HTTP service, upload data,
    # use a second embedding model, or use stale text from a prior material revision.
    has_text = conn.execute(
        "SELECT to_regclass('search_index.fragments') IS NOT NULL AS ready"
    ).fetchone()["ready"]
    source = (
        """
        LEFT JOIN LATERAL (
          SELECT string_agg(left(page.content, 1500), ' ' ORDER BY page.ordinal) AS text
          FROM (
            SELECT content, ordinal FROM search_index.fragments f
            WHERE f.workspace_id = m.workspace_id AND f.material_id = m.id
              AND f.ordinal > 0 AND f.index_revision = m.index_revision AND m.status = 'ready'
            ORDER BY f.ordinal LIMIT 3
          ) page
        ) extracted ON true
        """
        if has_text
        else ""
    )
    extracted_text = "extracted.text" if has_text else "NULL::text"
    materials = conn.execute(
        f"""
        SELECT m.id, m.title, m.author, t.name AS tag_name, m.original_filename, left(m.note_text, 5000) AS note_text,
               {extracted_text} AS extracted
          FROM materials m LEFT JOIN tags t ON (t.workspace_id, t.id) = (m.workspace_id, m.tag_id)
          {source}
         WHERE m.workspace_id = %s AND m.subject_id = %s AND m.folder_id IS NULL
           AND NOT m.folder_choice_explicit
         ORDER BY m.id
        """,
        (workspace_id, subject_id),
    ).fetchall()
    exclusions = conn.execute(
        """
        SELECT e.material_id, e.work_key FROM folder_proposal_exclusions e
        JOIN materials m ON m.workspace_id = e.workspace_id AND m.id = e.material_id
        WHERE m.workspace_id = %s AND m.subject_id = %s
        """,
        (workspace_id, subject_id),
    ).fetchall()
    return infer(
        subject_id, folders, materials,
        {(row["material_id"], row["work_key"]) for row in exclusions},
        aliases,
    )


def proposal_conflict():
    return error(409, "organization_changed", "Предложение изменилось. Обновите список")


@router.get("/subjects/{subject_id}/organization")
def proposals(workspace_id: UUID, subject_id: UUID, state: Services):
    with state.documents.connection() as conn:
        get_subject(conn, workspace_id, subject_id)
        proposed = load_proposals(conn, workspace_id, subject_id)
        decisions = {
            row["proposal_id"]: row["status"]
            for row in conn.execute(
                """
                SELECT proposal_id, status FROM folder_proposal_decisions
                WHERE workspace_id = %s AND subject_id = %s AND proposal_id = ANY(%s)
                """,
                (workspace_id, subject_id, [item.id for item in proposed]),
            )
        }
    return [
        item.card(decisions.get(item.id) == "snoozed")
        for item in proposed
        if decisions.get(item.id) not in {"accepted", "dismissed"}
    ]


def record(conn, key: tuple, status: str, action_key: str, result: dict):
    conn.execute(
        """
        INSERT INTO folder_proposal_decisions
            (workspace_id, subject_id, proposal_id, status, action_key, result)
        VALUES (%s, %s, %s, %s, %s, %s)
        ON CONFLICT (workspace_id, subject_id, proposal_id) DO UPDATE
            SET status = excluded.status, action_key = excluded.action_key, result = excluded.result
        """,
        (*key, status, action_key, Jsonb(jsonable_encoder(result))),
    )


@router.post("/subjects/{subject_id}/organization/{proposal_id}")
def decide(
    workspace_id: UUID, subject_id: UUID, state: Services, proposal_id: str, body: DecisionBody
):
    if not re.fullmatch(r"[a-f0-9]{64}", proposal_id):
        raise proposal_conflict()
    if body.action != "accept" and (body.name is not None or body.material_ids is not None):
        raise error(422, "invalid_decision", "Выбор материалов доступен только при подтверждении")
    action_key = fingerprint(
        [body.action, body.name, sorted(body.material_ids) if body.material_ids is not None else None]
    )
    key = (workspace_id, subject_id, proposal_id)

    with state.documents.connection() as conn:
        serialize_creates(conn, workspace_id)
        get_subject(conn, workspace_id, subject_id)
        previous = conn.execute(
            """
            SELECT status, action_key, result FROM folder_proposal_decisions
            WHERE workspace_id = %s AND subject_id = %s AND proposal_id = %s
            """,
            key,
        ).fetchone()
        if previous and previous["status"] in {"accepted", "dismissed"}:
            if previous["action_key"] == action_key:
                return previous["result"]
            raise proposal_conflict()

        def current():
            return next(
                (p for p in load_proposals(conn, workspace_id, subject_id) if p.id == proposal_id),
                None,
            )

        proposal = current()
        if proposal is None:
            raise proposal_conflict()
        if body.action != "accept":
            status = "dismissed" if body.action == "dismiss" else "snoozed"
            result = {"status": status}
            record(conn, key, status, action_key, result)
            return result
        ids = proposal.material_ids if body.material_ids is None else body.material_ids
        selected = set(ids)
        if not selected:
            raise error(422, "empty_selection", "Выберите хотя бы один материал")
        if len(selected) != len(ids) or not selected.issubset(proposal.material_ids):
            raise proposal_conflict()
        # Lock all members in a stable order, including ones being excluded.
        locked = conn.execute(
            """
            SELECT id FROM materials
            WHERE workspace_id = %s AND subject_id = %s AND id = ANY(%s)
              AND folder_id IS NULL AND NOT folder_choice_explicit
            ORDER BY id FOR UPDATE
            """,
            (workspace_id, subject_id, proposal.material_ids),
        ).fetchall()
        if len(locked) != len(proposal.material_ids) or (latest := current()) is None:
            raise proposal_conflict()

        if latest.folder_id is not None:
            if body.name is not None and body.name != latest.name:
                raise error(422, "invalid_decision", "Существующая папка уже имеет название")
            folder = get_folder(
                conn, workspace_id, latest.folder_id, subject_id=subject_id, lock=True
            )
        else:
            folder = insert_folder(conn, workspace_id, subject_id, body.name or latest.name)

        moved = conn.execute(
            """
            UPDATE materials SET folder_id = %s, folder_choice_explicit = true
            WHERE workspace_id = %s AND subject_id = %s AND id = ANY(%s)
              AND folder_id IS NULL AND NOT folder_choice_explicit
            """,
            (folder["id"], workspace_id, subject_id, ids),
        )
        if moved.rowcount != len(ids):
            raise proposal_conflict()
        for material_id in set(latest.material_ids) - selected:
            conn.execute(
                """
                INSERT INTO folder_proposal_exclusions (workspace_id, material_id, work_key)
                VALUES (%s, %s, %s) ON CONFLICT DO NOTHING
                """,
                (workspace_id, material_id, latest.key),
            )

        count = conn.execute(
            "SELECT count(*) AS total FROM materials WHERE workspace_id = %s AND folder_id = %s",
            (workspace_id, folder["id"]),
        ).fetchone()["total"]
        result = {
            "folder": {
                "id": folder["id"], "name": folder["name"], "subject_id": folder["subject_id"],
                "material_count": count,
            },
            "material_ids": sorted(selected),
        }
        record(conn, key, "accepted", action_key, result)
        return result
