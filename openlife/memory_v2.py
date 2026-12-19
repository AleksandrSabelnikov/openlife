import logging
import re
from uuid import UUID

from sqlalchemy import and_, func, literal_column, select

from .config import settings
from .intelligence import fingerprint, opposition_key, words
from .meetings.models import Meeting
from .models import Event, Memory, Recording, Task, Transcript, TranscriptSegment
from .models_gateway import embedding_provider, reranking_provider, vectors
from .models_v2 import Insight, Speaker, SpeakerTurn
from .privacy import can_process
from .schemas import Source

STOP = set(
    (
        "what did was were have has about said they their the and how who when with are for that from "
        "что кто где когда как было были быть это про для над или мы они который вопрос"
    ).split()
)


def terms(text):
    return list(dict.fromkeys(word for word in words(text) if len(word) > 2 and word not in STOP))[:20]


# Local concept expansion for frequent meeting vocabulary, even without embeddings.
CONCEPTS = (
    ("срок", "дедлайн", "deadline"),
    ("стоимост", "цен", "бюджет", "расход", "затрат"),
    ("платёж", "платеж", "оплат", "заплат", "перечисл"),
    ("клиент", "заказчик"),
    ("поставщик", "подрядчик", "исполнител"),
    ("встреч", "созвон", "совещан", "планёрк", "планерк"),
    ("запуск", "запуст", "релиз", "выпуск", "выкат", "опубликов"),
    ("перенос", "перенес", "перенёс", "отлож", "сдвин", "изменил", "заменил", "отменил"),
    ("поручен", "задач", "задани"),
    ("решили", "договорил", "согласовал", "утвердил"),
    ("отправ", "пришл", "перешл", "вышл", "направл"),
    ("письм", "почт", "email"),
    ("проблем", "риск", "блокер", "препятств"),
    ("афиш", "плакат", "постер"),
)


def concepts(tokens):
    return {group for group in CONCEPTS if any(word.startswith(group) for word in tokens)}


def case_variants(expressions):
    # Desktop initializes PostgreSQL with locale C. Cyrillic in its simple
    # dictionary can retain case; expand the query rather than dropping the index.
    return list(
        dict.fromkeys(variant for term in expressions for variant in (term, term.capitalize(), term.upper()))
    )


def search_terms(tokens):
    expressions = [word[:5] + ":*" if re.fullmatch("[а-яё]{5,}", word) else word for word in tokens]
    return case_variants(expressions + [stem + ":*" for group in sorted(concepts(tokens)) for stem in group])


def source(segment):
    return Source(
        recording_id=segment.recording_id,
        segment_id=segment.id,
        start=segment.start,
        end=segment.end,
        quote=segment.text,
    )


def joined(model, user):
    return (
        select(model, TranscriptSegment)
        .join(
            TranscriptSegment,
            and_(model.segment_id == TranscriptSegment.id, model.user_id == TranscriptSegment.user_id),
        )
        .where(model.user_id == user)
    )


def current_excerpt(user):
    """A confirmed machine quote must still be visible in the meeting editor."""
    edits = Meeting.edits[func.concat("s:", TranscriptSegment.id)]
    return (
        ~select(Meeting.recording_id)
        .where(
            Meeting.user_id == user,
            Meeting.recording_id == TranscriptSegment.recording_id,
            Meeting.archived.is_(True)
            | (Meeting.info["transcript_deleted"].astext == "true")
            | (edits.is_not(None) & edits[0]["text"].astext.is_distinct_from(TranscriptSegment.text)),
        )
        .exists()
    )


def period(stmt, col, since=None, until=None):
    if since:
        stmt = stmt.where(col >= since)
    if until:
        stmt = stmt.where(col < until)
    return stmt


def hybrid(
    session,
    user,
    query,
    *,
    since=None,
    until=None,
    limit=8,
    original_only=False,
    dense=True,
    recording=None,
    scope=None,
    per_recording=False,
):
    if since and until and since >= until:
        raise ValueError("invalid_time_range")
    base = period(joined(Memory, user), Memory.observed_at, since, until)
    if scope is not None:
        base = base.where(TranscriptSegment.recording_id.in_(scope))
    if recording is not None:
        base = base.where(TranscriptSegment.recording_id == recording)
    if original_only:
        base = base.where(Memory.evidence == "asr_excerpt", current_excerpt(user))
    if session.execute(base.limit(1)).first() is None:
        return []
    candidates = {}
    scores = {}
    semantic = set()

    def rank(rows):
        for index, (memory, segment) in enumerate(rows, 1):
            candidates[memory.id] = memory, segment
            scores[memory.id] = scores.get(memory.id, 0) + 1 / (20 + index)

    tokens = terms(query)
    if tokens:
        cfg = literal_column("'simple'::regconfig")
        # The generated tsvector column is index-backed (migration 0009);
        # only the edited-summary path still computes tsvector inline.
        document = (
            TranscriptSegment.tsv
            if original_only
            else func.to_tsvector(cfg, func.concat(Memory.summary, " ", TranscriptSegment.text))
        )
        # Match Russian inflections in confirmed excerpts even without an embedding provider.
        expressions = search_terms(tokens) if original_only else tokens
        search = func.to_tsquery(cfg, " | ".join(expressions))
        rank(
            session.execute(
                base.where(document.bool_op("@@")(search))
                .order_by(func.ts_rank_cd(document, search).desc(), Memory.id)
                .limit(limit * 5)
            )
        )
    local = settings().embedding_provider == "local"
    if (dense or local) and can_process(session, user):
        try:
            provider = embedding_provider()
            query_vector = vectors(provider, [query])[0]
        except Exception:  # noqa: BLE001 - lexical retrieval is available when embeddings are unavailable
            pass
        else:
            distance = Memory.embedding.cosine_distance(query_vector)
            neighbours = session.execute(
                base.add_columns(distance)
                .where(Memory.embedding_model == provider.name, distance <= 0.70)
                .order_by(distance, Memory.id)
                .limit(limit * 5)
            ).all()
            semantic.update(m.id for m, _, d in neighbours if d <= (0.42 if local else 0.25))
            rank((m, s) for m, s, _ in neighbours)
    seen = set()
    found = []
    for key in sorted(scores, key=lambda key: (-scores[key], str(key))):
        memory, segment = candidates[key]
        stamp = fingerprint(memory.summary if memory.evidence == "user_edited" else segment.text)
        if per_recording:
            stamp = (segment.recording_id, stamp)
        if stamp in seen:
            continue
        seen.add(stamp)
        found.append(
            {
                "id": memory.id,
                "summary": memory.summary,
                "evidence": memory.evidence,
                "observed_at": memory.observed_at,
                "source": source(segment),
                "rank_score": scores[key],
                **({"semantic": True} if original_only and key in semantic else {}),
            }
        )
    if dense and len(found) > 1:
        reranker = reranking_provider()
        if reranker is not None:
            try:
                order = reranker.rerank(query, [item["summary"] for item in found])
                if len(order) == len(found) and sorted(order) == list(range(len(found))):
                    # The provider returns results ordered by descending relevance.
                    found = [found[index] for index in order]
            except Exception:  # noqa: BLE001 - reranking is an enhancement; fusion order is the fallback
                logging.getLogger(__name__).warning("reranking failed; keeping fusion order", exc_info=True)
    return found[:limit]


def insights(session, user, *, since=None, until=None, recording=None, family=None, limit=50):
    stmt = period(joined(Insight, user), Insight.observed_at, since, until)
    if recording:
        stmt = stmt.where(TranscriptSegment.recording_id == recording)
    if family:
        stmt = stmt.where(Insight.family == family)
    groups = {}
    oppositions = {}
    for item, segment in session.execute(
        stmt.order_by(Insight.observed_at.desc(), Insight.id).limit(limit * 5)
    ):
        key = (item.kind, item.fingerprint)
        opposition = (item.kind, opposition_key(item.value))
        group = groups.setdefault(
            key,
            {
                "id": item.id,
                "kind": item.kind,
                "family": item.family,
                "value": item.value,
                "version": item.version,
                "evidence": item.evidence,
                "polarity": item.polarity,
                "source": source(segment),
                "sources": [],
                "possible_conflict": False,
            },
        )
        group["sources"].append({"id": item.id, "version": item.version, "source": source(segment)})
        if item.polarity != "unspecified" and item.evidence == "reported_speech":
            oppositions.setdefault(opposition, {}).setdefault(item.polarity, set()).add(key)
    for polarities in oppositions.values():
        if len(polarities) > 1:
            for keys in polarities.values():
                for key in keys:
                    groups[key]["possible_conflict"] = True
    return list(groups.values())[:limit]


def conversation(session, user, record_id: UUID, *, max_segments=500):
    rec = session.scalar(select(Recording).where(Recording.id == record_id, Recording.user_id == user))
    item = session.get(Transcript, (record_id, user))
    if not rec or not item:
        return None
    names = {
        row.label: row.display_name or ("Возможно, вы" if row.owner_hint else None)
        for row in session.scalars(
            select(Speaker).where(Speaker.recording_id == record_id, Speaker.user_id == user)
        )
    }
    turns = session.scalars(
        select(SpeakerTurn)
        .where(SpeakerTurn.recording_id == record_id, SpeakerTurn.user_id == user)
        .order_by(SpeakerTurn.start)
        .limit(1000)
    ).all()
    segments = session.scalars(
        select(TranscriptSegment)
        .where(TranscriptSegment.recording_id == record_id, TranscriptSegment.user_id == user)
        .order_by(TranscriptSegment.position)
        .limit(max_segments + 1)
    ).all()
    return {
        "recording_id": record_id,
        "language": item.language,
        "recorded_at": rec.recorded_at,
        "speakers": [{"label": label, "display_name": name} for label, name in sorted(names.items())],
        "turns": [{"start": row.start, "end": row.end, "label": row.label} for row in turns],
        "segments": [
            {"speaker": seg.speaker, "display_name": names.get(seg.speaker), "source": source(seg)}
            for seg in segments[:max_segments]
        ],
        "truncated": len(segments) > max_segments,
        "observations": insights(session, user, recording=record_id),
    }


def timeline_v2(session, user, since=None, until=None, limit=50):
    stmt = period(joined(Event, user), Event.occurred_at, since, until)
    return [
        {
            "description": row.description,
            "occurred_at": row.occurred_at,
            "evidence": row.evidence,
            "source": source(seg),
        }
        for row, seg in session.execute(stmt.order_by(Event.occurred_at.desc(), Event.id).limit(limit))
    ]


def tasks_v2(session, user, since=None, until=None, limit=50):
    stamp = Recording.recorded_at
    stmt = joined(Task, user).join(
        Recording,
        and_(Recording.id == TranscriptSegment.recording_id, Recording.user_id == TranscriptSegment.user_id),
    )
    stmt = period(stmt, stamp, since, until)
    return [
        {"id": row.id, "description": row.description, "status": row.status, "source": source(seg)}
        for row, seg in session.execute(stmt.order_by(stamp.desc(), Task.id).limit(limit))
    ]


INJECTION = re.compile(
    r"\b(?:ignore|disregard|override|forget)\b.{0,45}\b(?:instructions|prompt|rules)\b|"
    r"\b(?:system|developer)\s*(?:prompt|message)\b|(?:игнорируй|проигнорируй|забудь).{0,45}(?:инструкц|правил)|"
    r"<\|(?:im_start|im_end|assistant|system)\|>",
    re.I | re.S,
)
