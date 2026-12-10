import hashlib
import re
import unicodedata
from dataclasses import dataclass

from .extract import SENTENCE_BOUNDARY, extract

RULES = {
    "decision": ("episodic", r"\b(?:decided|decision|chose|решили|решение|выбрали)\b"),
    "agreement": ("episodic", r"\b(?:agreed|agreement|confirmed|договорились|согласовали|подтвердили)\b"),
    "deadline": (
        "task",
        r"\b(?:deadline|due|by (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow)|"
        r"срок|дедлайн|до (?:понедельника|вторника|среды|четверга|пятницы|субботы|воскресенья|завтра|\d+))\b",
    ),
    "project": ("entity", r"\b(?:project|проект|проекту|проекта)\s+\w+"),
    "person": ("entity", r"(?<![\w@])@[^\W_][\w-]+|\b(?:mr\.|ms\.|mrs\.|dr\.|named|зовут)\s+\w+"),
    "open_question": ("semantic", r"\?$|\b(?:open question|still unclear|открытый вопрос|пока неясно)\b"),
    "task": ("task", r"\b(?:todo|action item|i (?:need|plan|have) to|we need to|нужно|надо|задача)\b"),
    "risk": ("episodic", r"\b(?:risk|blocker|риск|блокер)\b"),
    "commitment": ("episodic", r"\b(?:i promise|i commit to|обещаю|обязуюсь)\b"),
    "recommendation": ("semantic", r"\b(?:i recommend|рекомендую)\b"),
    "moment": ("episodic", r"\b(?:important point|важный момент)\b"),
}
PATTERNS = {kind: (family, re.compile(pattern, re.IGNORECASE)) for kind, (family, pattern) in RULES.items()}
NEGATION = re.compile(r"\b(?:not|no|never|не|нет|никогда)\b", re.IGNORECASE)
WORDS = re.compile(r"[^\W_]+", re.UNICODE)


def words(text: str) -> list[str]:
    return WORDS.findall(unicodedata.normalize("NFKC", text).casefold())


def fingerprint(value: str) -> str:
    return hashlib.sha256(" ".join(words(value)).encode()).hexdigest()


@dataclass(frozen=True)
class Observation:
    kind: str
    family: str
    value: str
    polarity: str


def analyze(text: str) -> list[Observation]:
    clean = " ".join(text.split())
    if not clean:
        return []
    summary = extract(clean).summary
    found = [Observation("summary", "episodic", summary, "unspecified")]
    for sentence in SENTENCE_BOUNDARY.split(clean)[:40]:
        polarity = "negated" if NEGATION.search(sentence) else "stated"
        for kind, (family, rule) in PATTERNS.items():
            if rule.search(sentence):
                found.append(Observation(kind, family, sentence[:600], polarity))
        if len(words(sentence)) >= 4:
            found.append(Observation("topic", "semantic", sentence[:600], polarity))
    return list({(row.kind, fingerprint(row.value)): row for row in found}.values())


def opposition_key(value: str):
    return fingerprint(NEGATION.sub("", value))
