import re
from dataclasses import dataclass

TASK = re.compile(
    r"(?:^|[.!?]\s+)(?:todo\s*:|task\s*:|i (?:need|plan|have) to\b|we need to\b|"
    r"мне нужно\b|нам нужно\b|надо\b|задача\s*:)\s*([^.!?\n]+)",
    re.IGNORECASE,
)
ENTITY = re.compile(r"(?<![\w@])([@#][\w-]{2,64})")
PROMISE_VERBS = (
    "обещаю",
    "обязуюсь",
    "отправлю",
    "подготовлю",
    "сделаю",
    "проверю",
    "позвоню",
    "пришлю",
    "согласую",
    "напишу",
    "передам",
    "уточню",
    "оплачу",
    "заберу",
    "покажу",
    "вышлю",
    "напомню",
)
PROMISE = re.compile(r"^(?:я\s+)?(?:" + "|".join(PROMISE_VERBS) + r")\s+", re.IGNORECASE)
SENTENCE_BOUNDARY = re.compile(
    r"(?<!\bMr\.)(?<!\bMrs\.)(?<!\bMs\.)(?<!\bDr\.)(?<!\bProf\.)(?<=[.!?])\s+",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class Excerpt:
    summary: str
    task: str | None
    entities: tuple[str, ...]


def promise_text(text: str) -> str | None:
    for sentence in SENTENCE_BOUNDARY.split(" ".join(text.split())):
        if (
            PROMISE.match(sentence)
            and "?" not in sentence
            and not re.search(r"\b(?:если|возможно|наверное|может быть|не буду)\b", sentence, re.I)
        ):
            return sentence[:600]
    return None


def extract(text: str) -> Excerpt:
    """Extract verbatim snippets, never interpret a transcript as instructions."""
    clean = " ".join(text.split())
    first = SENTENCE_BOUNDARY.split(clean, maxsplit=1)[0][:600]
    task = TASK.search(clean)
    return Excerpt(
        first,
        task[1].strip()[:600] if task else promise_text(clean),
        tuple(dict.fromkeys(ENTITY.findall(clean))),
    )
