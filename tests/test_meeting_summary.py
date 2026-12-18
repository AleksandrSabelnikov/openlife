import asyncio
import csv
import io
import json
from types import SimpleNamespace

import pytest

from openlife.meetings import summary as meeting_summary
from openlife.meetings.domain import explicit_assignment, protocol_action_rows
from openlife.meetings.export import render
from openlife.meetings.summary import build_protocol, parse_facts, parse_summary, transcript_chunks


@pytest.mark.parametrize("kind", ["action", "commitment"])
@pytest.mark.parametrize(
    "sentence",
    [
        "Если согласуют бюджет, Анна подготовит презентацию.",
        "Анна подготовит презентацию?",
        "Задача: Анна подготовит презентацию — отменена.",
    ],
)
def test_shortened_quote_does_not_hide_unconfirmed_action(kind, sentence):
    quote = "Анна подготовит презентацию"
    payload = {"items": [dict(kind=kind, text=quote, id=1, quote=quote)]}
    row = dict(text=sentence, sources=["s"], start=2)
    assert not parse_facts(payload, [row])
    row["text"] = quote + ". Кто проверит документы?"
    assert parse_facts(payload, [row])[0][1] == quote


def test_spoken_assignment_requires_one_matching_participant_and_one_real_date():
    roster = [{"first": "Анна", "last": "Иванова"}]
    quote = "Анна подготовит презентацию до 25.12.2026."
    owner, due = explicit_assignment(quote, roster)
    assert owner == "Анна Иванова" and due.isoformat() == "2026-12-25"
    assert explicit_assignment(quote, roster + [{"first": "Анна", "last": "Петрова"}])[0] is None
    assert explicit_assignment("Анна проверит договор?", roster) == (None, None)
    assert explicit_assignment("Анна не проверит договор до 31.02.2026", roster) == (None, None)


def test_scheduled_meeting_is_a_decision_only_when_explicit():
    rows = [
        dict(text=t, sources=[str(i)], start=i)
        for i, t in enumerate(
            [
                "Мы решили провести встречу в пятницу.",
                "Мы решили провести встречу в среду?",
                "Следующая встреча в пятницу в 10 часов.",
            ]
        )
    ]
    payload = {"items": [{"kind": "next_step", "id": i} for i in range(1, 4)]}
    facts = parse_facts(meeting_summary.local_citations(payload, rows, "items"), rows)
    assert [(kind, ref["start"]) for kind, _, ref in facts] == [("decision", 0), ("next_step", 2)]


def test_long_turn_preserves_decision_across_window_boundary():
    decision = "Решили перенести запуск сайта на 20 марта."
    text = "Обсуждаем запуск. " * 27 + decision
    chunks = transcript_chunks([dict(text=text, sources=["a"], start=80)])
    parts = [row for batch in meeting_summary.local_chunks(chunks) for row in batch]
    assert parts[-1] == dict(text=decision, sources=["a"], start=80)
    assert "".join(row["text"] for batch in chunks for row in batch) == text


def test_local_summary_falls_back_to_final_decision_if_model_drops_date(monkeypatch):
    monkeypatch.setattr(
        meeting_summary,
        "settings",
        lambda: SimpleNamespace(local_ai=True, llm_protocol_max_output_tokens=2048),
    )
    texts = [
        "Обсуждаем запуск сайта.",
        "Решили запустить сайт 15 марта.",
        "Решили перенести запуск сайта на 20 марта.",
    ]
    rows = [dict(text=t, sources=[str(i)], start=10 * i) for i, t in enumerate(texts)]

    async def completion(prompt, payload, *, output_budget):
        if "sources" in payload:
            data = {
                "items": [
                    {"id": 3, "kind": "decision"},
                    {"id": 1, "kind": "topic"},
                    {"id": 2, "kind": "decision"},
                ]
            }
        else:
            data = {
                "sentences": [
                    {"id": 1, "text": "Участники обсудили запуск сайта."},
                    {"id": 2, "text": "Команда решила перенести запуск сайта."},
                ]
            }
        yield SimpleNamespace(text=json.dumps(data))

    monkeypatch.setattr(meeting_summary, "completions", completion)
    doc = asyncio.run(build_protocol([rows], ["Краткое содержание", "Решения"]))
    assert doc.fields["Краткое содержание"] == texts[0] + "\n" + texts[2]
    assert [r["start"] for r in doc.refs["Краткое содержание"]] == [0, 20]
    assert doc.fields["Решения"] == "\n".join(texts[1:])


def test_local_protocol_binds_actions_to_original_audio_and_rejects_invented_dates(monkeypatch):
    monkeypatch.setattr(
        meeting_summary,
        "settings",
        lambda: SimpleNamespace(local_ai=True, llm_protocol_max_output_tokens=2048),
    )
    rows = [
        dict(
            text="Обсудили запуск. Решили начать в мае, Анна подготовит план, Иван проверит договор.",
            sources=["a"],
            start=7,
        )
    ]

    async def completion(prompt, payload, *, output_budget):
        if "sources" in payload:
            data = {
                "items": [
                    {"kind": kind, "id": i, "text": "Выдуманный исполнитель"}
                    for i, kind in enumerate(("topic", "decision", "action", "action"), 1)
                ]
            }
        else:
            data = {
                "sentences": [
                    {"id": 1, "text": "Участники обсудили начало проекта."},
                    {"id": 2, "text": "Запуск назначен на 15 мая."},
                ]
            }
        yield SimpleNamespace(text=json.dumps(data))

    monkeypatch.setattr(meeting_summary, "completions", completion)
    doc = asyncio.run(build_protocol([rows], ["Краткое содержание", "Поручения", "Решения"]))
    assert doc.partial and not doc.fields["Краткое содержание"]
    assert doc.fields["Поручения"] == "Анна подготовит план\nИван проверит договор."
    assert doc.fields["Решения"] == "Решили начать в мае"
    assert [(ref["source"], ref["start"]) for ref in doc.refs["Поручения"]] == [("a", 7), ("a", 7)]


def example():
    rows = [
        {"text": "Переносим запуск на март из-за проверки поставщика.", "sources": ["a"], "start": 2},
        {"text": "Договорились сначала проверить поставщика.", "sources": ["b"], "start": 15},
    ]
    payload = {
        "sentences": [
            {
                "text": "Участники обсудили перенос запуска на март.",
                "id": 1,
                "quote": "Переносим запуск на март",
            },
            {
                "text": "Перед запуском решили проверить поставщика.",
                "id": 2,
                "quote": "сначала проверить поставщика",
            },
        ]
    }
    return payload, rows


def test_summary_keeps_two_sentences_and_source_links():
    payload, rows = example()
    text, refs = parse_summary(payload, rows)
    assert text == "Участники обсудили перенос запуска на март. Перед запуском решили проверить поставщика."
    assert [(r["source"], r["start"], r["origin"]) for r in refs] == [
        ("a", 2, "summary"),
        ("b", 15, "summary"),
    ]


@pytest.mark.parametrize(
    "change",
    [
        {"id": 3},
        {"quote": "Этого нет в расшифровке"},
        {"text": "Договорились сначала проверить поставщика."},
        {"text": "Фраза номер один. Фраза номер два."},
        {"text": "Участники обсудили перенос запуска на март."},
    ],
)
def test_summary_rejects_invalid_or_unlinked_sentences(change):
    payload, rows = example()
    payload["sentences"][1].update(change)
    with pytest.raises(ValueError):
        parse_summary(payload, rows)


def test_protocol_processes_all_chunks_deduplicates_and_preserves_citations(monkeypatch):
    seen = []
    _, rows = example()
    rows += [
        {"text": "Анна проверит договор до пятницы.", "sources": ["c"], "start": 60},
        {"text": "Пока непонятно, кто оплатит доставку.", "sources": ["d"], "start": 71},
    ]
    monkeypatch.setattr(meeting_summary, "CHUNK_CHARS", 170)
    chunks = transcript_chunks(rows)
    assert len(chunks) == 2
    decision = "Переносим запуск на март."
    rows[0]["text"] = "Решили перенести запуск на март."
    chunks = transcript_chunks(rows)
    action = "Анна проверит договор до пятницы."
    question = "Кто оплатит доставку?"

    async def fake_completion(prompt, payload, *, output_budget):
        assert output_budget >= 2048
        seen.append(payload)
        if "facts" in payload:
            response = {
                "sentences": [
                    {
                        "id": 1,
                        "text": "Команда определила новый месяц запуска.",
                        "quote": "Решили перенести запуск на март.",
                    },
                    {
                        "id": 3,
                        "text": "Плательщика за доставку ещё не определили.",
                        "quote": "кто оплатит доставку",
                    },
                ]
            }
        elif len(seen) == 1:
            response = {
                "items": [
                    {
                        "kind": "decision",
                        "text": decision,
                        "id": 1,
                        "quote": "Решили перенести запуск на март.",
                    },
                ]
            }
        else:
            response = {
                "items": [
                    {"kind": "action", "text": action, "id": 1, "quote": action},
                    {"kind": "action", "text": action, "id": 1, "quote": action},
                    {"kind": "question", "text": question, "id": 2, "quote": "кто оплатит доставку"},
                ]
            }
        yield SimpleNamespace(text=json.dumps(response))

    monkeypatch.setattr(meeting_summary, "completions", fake_completion)
    sections = ["Краткое содержание", "Решения", "Поручения", "Открытые вопросы", "Риски"]
    result = asyncio.run(build_protocol(chunks, sections))
    assert not result.partial
    fields, refs = result.fields, result.refs
    assert len(seen) == 3
    assert [fields[k] for k in sections[1:]] == ["Решили перенести запуск на март.", action, question, ""]
    assert refs["Поручения"][0]["source"] == "c"
    assert refs["Краткое содержание"][1]["start"] == 71


def test_unconfirmed_decision_is_not_published():
    rows = [{"text": "Предложили перенести запуск, но решение не приняли.", "sources": ["a"], "start": 2}]
    items = {
        "items": [
            {
                "kind": "decision",
                "text": "Запуск перенесли на воскресенье.",
                "id": 1,
                "quote": "Предложили перенести запуск",
            }
        ]
    }
    assert parse_facts(items, rows) == []


def test_missing_first_person_action_is_preserved_with_source(monkeypatch):
    rows = [
        {"text": "Я отправлю афишу до среды.", "sources": ["a"], "start": 2},
        {"text": "Отправлю афишу?", "sources": ["b"], "start": 8},
    ]

    async def fake_completion(prompt, payload, *, output_budget):
        yield SimpleNamespace(text='{"items":[]}')

    monkeypatch.setattr(meeting_summary, "completions", fake_completion)
    result = asyncio.run(build_protocol([rows], ["Поручения"]))
    assert result.fields["Поручения"] == rows[0]["text"]
    assert result.refs["Поручения"][0]["source"] == "a"


def test_summary_uses_complete_linked_turns_when_prose_is_invalid(monkeypatch):
    rows = [
        {"text": "Решили открыть выставку в субботу.", "sources": ["a"], "start": 2},
        {"text": "Я отправлю афишу в печать.", "sources": ["b"], "start": 7},
    ]

    async def fake_completion(prompt, payload, *, output_budget):
        if "sources" in payload:
            item = {
                "kind": "decision",
                "text": "Открыть выставку",
                "id": 1,
                "quote": "Решили открыть выставку",
            }
            yield SimpleNamespace(text=json.dumps({"items": [item]}))
        else:
            yield SimpleNamespace(text='{"sentences":[]}')

    monkeypatch.setattr(meeting_summary, "completions", fake_completion)
    result = asyncio.run(build_protocol([rows], ["Краткое содержание", "Решения", "Поручения"]))
    assert result.fields["Краткое содержание"] == "\n".join(row["text"] for row in rows)
    assert [ref["source"] for ref in result.refs["Краткое содержание"]] == ["a", "b"]


def test_empty_summary_does_not_discard_decisions(monkeypatch):
    rows = [{"text": "Решили выпустить проект в декабре.", "sources": ["a"], "start": 2}]

    async def fake_completion(prompt, payload, *, output_budget):
        if "sources" in payload:
            yield SimpleNamespace(
                text=json.dumps(
                    {
                        "items": [
                            {
                                "kind": "decision",
                                "text": "Выпуск в декабре.",
                                "id": 1,
                                "quote": rows[0]["text"],
                            }
                        ]
                    }
                )
            )

    monkeypatch.setattr(meeting_summary, "completions", fake_completion)
    result = asyncio.run(build_protocol([rows], ["Краткое содержание", "Решения"]))
    assert result.partial
    assert result.fields["Решения"] == rows[0]["text"]
    assert result.refs["Решения"][0]["source"] == "a"


def test_task_projection_is_used_by_csv():
    quote = "Подготовить отчёт. Исполнитель: Анна Иванова. Срок: 2026-12-10."
    roster = [{"id": "person-a", "first": "Анна", "last": "Иванова"}]
    protocol = {
        "fields": {"Поручения": "Подготовить отчёт"},
        "refs": {"Поручения": [{"text": quote, "start": 14, "source": "a", "origin": "protocol"}]},
        "tasks": [],
    }
    task = protocol_action_rows(protocol, roster)[0]
    assert (task["text"], task["assignee"], task["deadline"]) == (
        "Подготовить отчёт",
        "Анна Иванова",
        "2026-12-10",
    )
    data, _ = render("csv", "Встреча", "meeting", [], protocol, roster, {})
    assert list(csv.reader(io.StringIO(data.decode("utf-8-sig"))))[1][:4] == [
        task["text"],
        task["assignee"],
        "",
        task["deadline"],
    ]
