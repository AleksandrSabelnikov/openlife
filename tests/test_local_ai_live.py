"""Opt-in desktop inference checks. Uses only synthetic text and preinstalled weights."""

import asyncio
import os
from pathlib import Path

import pytest

from openlife import local_ai
from openlife.chat import GENERAL_SYSTEM, GeneralAnswer
from openlife.config import BUILTIN_AI, model_context, settings
from openlife.llm import completions
from openlife.meetings.domain import protocol_action_rows
from openlife.meetings.summary import build_protocol

ROOT = os.getenv("OPENLIFE_TEST_QWEN_DIR")
pytestmark = [
    pytest.mark.real_ai,
    pytest.mark.skipif(not ROOT, reason="set OPENLIFE_TEST_QWEN_DIR to a local installation"),
]


@pytest.fixture(autouse=True)
def desktop_model():
    root = Path(ROOT).resolve()
    assert local_ai.installed(root)
    config = settings().model_copy(
        update=dict(
            desktop_dir=root,
            builtin_ai_dir=root,
            llm_mode="external",
            llm_without_key=True,
            llm_url=BUILTIN_AI,
            llm_model=local_ai.MODEL,
            llm_timeout_seconds=120,
        )
    )
    token = model_context.set(config)
    try:
        yield
    finally:
        model_context.reset(token)


def test_builtin_general_answer_in_russian():
    async def ask():
        payload = {"question": "Объясни, что такое протокол встречи"}
        raw = "".join([event.text async for event in completions(GENERAL_SYSTEM, payload)])
        return GeneralAnswer.model_validate_json(raw).answer

    answer = asyncio.run(ask())
    assert answer and "протокол" in answer.casefold()


def test_builtin_protocol_keeps_decision_and_assigns_only_confirmed_action():
    texts = [
        "Обсуждаем запуск нового сайта.",
        "Мы решили запустить сайт в пятницу.",
        "Анна подготовит презентацию до 25.12.2026.",
        "Если согласуют бюджет, Иван проверит договор.",
        "Задача: отправить отчёт отменена.",
        "Мы решили увеличить бюджет?",
    ]
    rows = [dict(text=text, sources=[str(i)], start=3 * i) for i, text in enumerate(texts)]
    doc = asyncio.run(
        build_protocol([rows], ["Краткое содержание", "Решения", "Поручения", "Открытые вопросы"])
    )
    assert doc.fields["Решения"] == texts[1]
    assert doc.fields["Поручения"] == texts[2]
    assert doc.fields["Краткое содержание"]
    for refs in doc.refs.values():
        for ref in refs:
            index = int(ref["source"])
            assert ref["text"] in texts[index] and ref["start"] == rows[index]["start"]
    (task,) = protocol_action_rows(vars(doc), [{"first": "Анна", "last": "Иванова"}])
    assert (task["assignee"], task["deadline"]) == ("Анна Иванова", "2026-12-25")


def test_builtin_summary_tracks_final_decision_across_batches():
    texts = [
        "Обсуждаем запуск нового сайта.",
        "Мы решили запустить сайт 15 марта.",
        *[f"На странице {i} есть описание товара и фотографии." for i in range(1, 13)],
        "Анна подготовит презентацию.",
        *[f"В каталоге есть раздел номер {i} с новинками." for i in range(1, 12)],
        "Мы решили перенести запуск сайта на 20 марта.",
        "Предлагаю перенести запуск сайта на 25 марта.",
    ]
    rows = [dict(text=text, sources=[str(i)], start=10 * i) for i, text in enumerate(texts)]
    doc = asyncio.run(build_protocol([rows], ["Краткое содержание", "Решения", "Поручения"]))
    assert texts[14] in doc.fields["Поручения"]
    assert texts[-2] in doc.fields["Решения"] and "25 марта" not in doc.fields["Решения"]
    summary = doc.fields["Краткое содержание"]
    assert "20 марта" in summary and "15 марта" not in summary and "25 марта" not in summary
    assert doc.refs["Краткое содержание"][-1]["start"] == 260
