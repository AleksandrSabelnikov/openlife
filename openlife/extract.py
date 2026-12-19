import re
from dataclasses import dataclass

TASK = re.compile(
    r"^(?:todo\s*:|task\s*:|i (?:need|plan|have) to\b|we need to\b|"
    r"мне нужно\b|нам нужно\b|надо\b|задача\s*:)\s*(\S.*)",
    re.IGNORECASE,
)
ENTITY = re.compile(r"(?<![\w@])([@#][\w-]{2,64})")
ASSIGNMENT_VERB = r"(?:подготовит|проверит|согласует|отправит|пришлёт|пришлет|сделает|передаст|уточнит)"
TENTATIVE = re.compile(
    r"\?|\b(?:если|возможно|наверное|может быть|предварительно|предлагаю|предложили|"
    r"if|might|maybe|propose|proposed)\b",
    re.I,
)
WITHDRAWN = re.compile(
    rf"\b(?:отменен[аоы]?|отменён|снята с повестки|сняли задачу|отменили (?:задачу|поручение)|"
    rf"не (?:буду|будет|будем|будут|надо|нужно|требуется|обещаю|{ASSIGNMENT_VERB})|"
    r"cancelled|canceled|will not|won't|no longer needed)\b",
    re.I,
)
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


def unconfirmed_action(sentence: str) -> bool:
    return bool(TENTATIVE.search(sentence) or WITHDRAWN.search(sentence))


def promise_text(text: str) -> str | None:
    for sentence in SENTENCE_BOUNDARY.split(" ".join(text.split())):
        if unconfirmed_action(sentence):
            continue
        if PROMISE.match(sentence):
            return sentence[:600]
        # Whisper can join a decision and a first-person promise with a comma.
        # Keep the whole sentence for uncertainty checks, not just the suffix.
        if re.search(
            r"\b(?:что|сказал[аи]?|ответил[аи]?|цитирую|будто|чтобы|пока|когда|бы)\b|[«»\"]", sentence, re.I
        ):
            continue
        for clause in re.split(r"[,;]\s+(?=я\s)", sentence, flags=re.I)[1:]:
            if PROMISE.match(clause):
                return clause[:600]
    return None


DELIVERY = re.compile(
    r"^(?:я\s+)?(?:отправлю|пришлю|вышлю|передам|покажу|напишу|позвоню|напомню)\s+",
    re.I,
)


def promise_recipient(text: str, participants: list[dict]) -> str | None:
    """Keep the original dative form; attendance alone is not evidence of a recipient."""
    verb = DELIVERY.match(text)
    if not verb:
        return None
    phrase = re.sub(
        r"^(?:письмо|макет|отч[её]т|смету|документы|договор|афишу|приглашения|план)\s+",
        "",
        text[verb.end() :],
        flags=re.I,
    )
    direct = re.match(
        r"(@[\w-]{2,64}|клиенту|заказчику|команде|партнёру|подрядчику|коллегам)(?=\s|[.,!]|$)", phrase, re.I
    )
    if direct:
        return direct[1]
    names = set()
    for participant in participants:
        name = (participant.get("first") or "").strip().casefold()
        if not re.fullmatch("[а-яё]{3,}", name):
            continue
        if name.endswith("ия"):
            names.add(name[:-1] + "и")
        elif name.endswith(("а", "я")):
            names.add(name[:-1] + "е")
        elif name.endswith(("ь", "й")):
            names.add(name[:-1] + "ю")
        elif name[-1] not in "аеёиоуыэюя":
            names.add(name + "у")
    # Do not infer the recipient from a prepositional phrase or a third party.
    match = re.match(r"([А-ЯЁ][а-яё]+)\b", phrase)
    return match[1] if match and match[1].casefold() in names else None


def extract(text: str) -> Excerpt:
    """Extract verbatim snippets, never interpret a transcript as instructions."""
    clean = " ".join(text.split())
    first = SENTENCE_BOUNDARY.split(clean, maxsplit=1)[0][:600]
    task = next(
        (
            match
            for sentence in SENTENCE_BOUNDARY.split(clean)
            if (match := TASK.match(sentence)) and not unconfirmed_action(sentence)
        ),
        None,
    )
    return Excerpt(
        first,
        task[1].rstrip(".!…").strip()[:600] if task else promise_text(clean),
        tuple(dict.fromkeys(ENTITY.findall(clean))),
    )
