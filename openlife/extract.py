import re
from dataclasses import dataclass

TASK = re.compile(
    r"(?:^|[.!?]\s+)(?:todo\s*:|task\s*:|i (?:need|plan|have) to\b|we need to\b|"
    r"мне нужно\b|нам нужно\b|надо\b|задача\s*:)\s*([^.!?\n]+)",
    re.IGNORECASE,
)
ENTITY = re.compile(r"(?<![\w@])([@#][\w-]{2,64})")
PROMISE = re.compile(
    r"^(?:я\s+)?(?:обещаю|обязуюсь|отправлю|подготовлю|сделаю|проверю|позвоню|пришлю|согласую)\s+",
    re.IGNORECASE,
)
SENTENCE_BOUNDARY = re.compile(
    r"(?<!\bMr\.)(?<!\bMrs\.)(?<!\bMs\.)(?<!\bDr\.)(?<!\bProf\.)(?<=[.!?])\s+",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class Excerpt:
    summary: str
    task: str | None
    entities: tuple[str, ...]


def extract(text: str) -> Excerpt:
    """Extract verbatim snippets, never interpret a transcript as instructions."""
    clean = " ".join(text.split())
    first = SENTENCE_BOUNDARY.split(clean, maxsplit=1)[0][:600]
    task = TASK.search(clean)
    promise = next(
        (s for s in SENTENCE_BOUNDARY.split(clean) if PROMISE.match(s) and not s.endswith("?")), None
    )
    return Excerpt(
        first,
        task[1].strip()[:600] if task else promise[:600] if promise else None,
        tuple(dict.fromkeys(ENTITY.findall(clean))),
    )
