from io import BytesIO
from types import SimpleNamespace
from xml.etree import ElementTree
from zipfile import ZipFile

from openlife.meetings.domain import BUILTINS, attributed_protocol, generate, observations
from openlife.meetings.export import docx


def test_decision_not_to_move_launch_is_distinct_from_no_decision():
    text = "Мы не решили дату. Решили не переносить запуск. Мы решили увеличить бюджет?"
    evidence = observations([dict(text=text, sources=["s"], start=2, speaker=None)])
    assert [r["text"] for r in evidence if r["kind"] == "decision"] == ["Решили не переносить запуск."]


def test_local_highlights_keep_evidence_without_promoting_questions_to_decisions():
    meeting = SimpleNamespace(
        info=dict(
            template_spec=BUILTINS["0"],
            organization="",
            date="2026-12-09",
            participants=[],
            description="",
            analysis=True,
        ),
        edits={},
    )
    rows = [
        dict(text=text, start=i * 3, speaker=None, sources=[str(i)])
        for i, text in enumerate(
            [
                "Всем привет!",
                "Мы решили запустить сайт?",
                "Мы решили проверить отчёт.",
                "Мы решили проверить отчёт!",
                "Риск: нет доступа к серверу.",
            ]
        )
    ]
    doc = attributed_protocol(meeting, rows, generate(meeting, rows, []))
    summary = doc["fields"]["Краткое содержание"]
    assert summary == "\n".join(rows[i]["text"] for i in (1, 2, 4))
    assert [ref["start"] for ref in doc["refs"]["Краткое содержание"]] == [3, 6, 12]
    assert "запустить сайт" not in doc["fields"]["Решения"]
    with ZipFile(BytesIO(docx("Встреча", doc, "fixture"))) as archive:
        contents = "".join(ElementTree.fromstring(archive.read("word/document.xml")).itertext())
        assert "Ключевые реплики" in contents and "Краткое описание ещё не сформировано" not in contents
        assert rows[4]["text"] in contents and "Источник · 00:00:12" in contents


def test_speaker_attribution_follows_mapping_without_changing_assignee_or_manual_prose():
    m = SimpleNamespace(info={"participants": []}, edits={})
    rows = [{"sources": ["seg"], "speaker": "speaker-2"}]
    ref = {"source": "seg", "text": "Подготовить отчёт"}
    doc = {
        "status": "draft",
        "fields": {"Поручения": ref["text"], "Цель": "Мой текст"},
        "refs": {"Поручения": [ref], "Цель": []},
        "tasks": [{**ref, "assignee": "Анна"}],
    }
    assert attributed_protocol(m, rows, doc)["tasks"][0]["author"] == "Спикер 2"
    m.edits = {"mapping": {"speaker-2": "id"}, "people": [{"id": "id", "first": "Иван", "last": ""}]}
    named = attributed_protocol(m, rows, doc)
    assert named["tasks"][0]["author"] == "Иван" and named["tasks"][0]["assignee"] == "Анна"
    assert named["fields"] == {"Поручения": "Иван: Подготовить отчёт", "Цель": "Мой текст"}
    assert doc["fields"]["Поручения"] == ref["text"]
    assert (
        attributed_protocol(m, [*rows, {"sources": ["seg"], "speaker": "speaker-3"}], doc)["tasks"][0][
            "author"
        ]
        == "Спикер не определён"
    )


def test_formats_use_the_same_evidence_for_different_documents():
    rows = [
        {
            "text": "Вчера я исправил ошибку. Сегодня планирую проверить отчёт.",
            "start": 2,
            "speaker": "speaker-1",
            "sources": ["a"],
        },
        {"text": "Блокер: нет доступа к стенду.", "start": 10, "speaker": None, "sources": ["b"]},
        {"text": "Мы не решили менять бюджет.", "start": 15, "speaker": None, "sources": ["c"]},
    ]
    docs = {}
    for spec in BUILTINS.values():
        meeting = SimpleNamespace(
            info={
                "template_spec": spec,
                "organization": "",
                "date": "2026-12-09",
                "participants": [],
                "description": "",
                "analysis": True,
            },
            edits={},
        )
        docs[spec["name"]] = generate(meeting, rows, [])
    meeting.info["template_spec"] = BUILTINS["1"]
    meeting.edits = {
        "people": [{"id": "p", "first": "Анна", "last": "Иванова"}],
        "mapping": {"speaker-1": "p"},
    }
    named = generate(meeting, rows, [])
    assert named["fields"]["Планы"] == "Анна Иванова: Сегодня планирую проверить отчёт."
    assert named["fields"]["Блокеры"] == docs["Дейлик"]["fields"]["Блокеры"]
    daily = docs["Дейлик"]
    assert set(docs) == {
        "Стандартная встреча",
        "Дейлик",
        "Детальный",
        "Митинг",
        "Стендап",
        "Представительская встреча",
        "Юридическая встреча",
    }
    assert daily["fields"]["Что сделано"] == "Вчера я исправил ошибку."
    assert daily["fields"]["Планы"] == "Сегодня планирую проверить отчёт."
    assert daily["refs"]["Блокеры"][0]["source"] == "b"
    assert docs["Стандартная встреча"]["fields"]["Решения"] == ""
    assert docs["Стендап"]["fields"]["Что сделано"] == daily["fields"]["Что сделано"]
    assert "Нужна помощь" in docs["Стендап"]["fields"]
    assert "Повестка" in docs["Митинг"]["fields"]
    assert "Позиции сторон" in docs["Представительская встреча"]["fields"]
    assert "Упомянутые документы" in docs["Юридическая встреча"]["fields"]
    assert any(r["source"] == "c" for r in docs["Детальный"]["refs"]["Ход обсуждения"])
