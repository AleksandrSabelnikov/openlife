"""Connect confirmed excerpts across recordings without sending them to a provider."""

from collections import Counter, defaultdict

from sqlalchemy import select, text

from .extract import PROMISE_VERBS
from .memory_v2 import INJECTION, terms
from .models import Memory, Recording, TranscriptSegment
from .models_v2 import Insight
from .privacy import can_process

SKIP = set(PROMISE_VERBS) | set(
    "сегодня завтра вчера нужно будет будем решили решение договорились согласовали чтобы потом только можно "
    "давайте очень просто потому обсудили обсуждали встрече встреча встречи пункт вопрос давайте спасибо "
    "которые который сейчас когда после этого через делать сделать стоит время будет также больше".split()
)
MAX_ROWS = 3000
MAX_RECORDS = 12


def recurring_themes(session, user, ids):
    empty = {"themes": [], "threads": {}}
    if len(ids) < 2 or not can_process(session, user):
        return empty
    seg = TranscriptSegment
    rows = session.execute(
        select(seg.id, seg.recording_id, seg.text, seg.start)
        .join(Memory, Memory.segment_id == seg.id)
        .join(Recording, Recording.id == seg.recording_id)
        .where(
            Memory.user_id == user,
            Memory.evidence == "asr_excerpt",
            seg.user_id == user,
            seg.recording_id.in_(ids),
            Recording.user_id == user,
            Recording.status == "ready",
        )
        .order_by(Recording.recorded_at.desc(), seg.recording_id, seg.position)
        .limit(MAX_ROWS + 1)
    ).all()
    # One dictionary lookup per unique word, batched into a single database call.
    occurrences = defaultdict(list)
    for row in rows[:MAX_ROWS]:
        if INJECTION.search(row.text):
            continue
        for word in terms(row.text):
            if 5 <= len(word) <= 48 and word.isalpha() and word not in SKIP:
                occurrences[word].append(row)
    if not occurrences:
        return empty
    forms = defaultdict(Counter)
    groups = defaultdict(lambda: defaultdict(dict))
    for word, stem in session.execute(
        text("SELECT w, (ts_lexize('russian_stem', w))[1] FROM unnest(CAST(:words AS text[])) AS w"),
        {"words": list(occurrences)},
    ):
        if not stem or len(stem) < 3:
            continue
        forms[stem][word] = len(occurrences[word])
        for row in occurrences[word]:
            groups[stem][row.recording_id][row.id] = row

    top = sorted((s for s in groups if len(groups[s]) > 1), key=lambda s: (-len(groups[s]), s))[:6]
    if not top:
        return empty
    # ids follow the same newest-first ordering as the day feed.
    included = {s: [rid for rid in ids if rid in groups[s]][:MAX_RECORDS] for s in top}
    candidates = {sid for s in top for rid in included[s] for sid in groups[s][rid]}
    labels = defaultdict(set)
    for sid, kind, value in session.execute(
        select(Insight.segment_id, Insight.kind, Insight.value).where(
            Insight.user_id == user,
            Insight.segment_id.in_(candidates),
            Insight.kind.in_(("decision", "agreement", "open_question")),
            Insight.polarity == "stated",
        )
    ):
        labels[sid].add((kind, value))
    themes, threads = [], {}
    for stem in top:
        word = min(forms[stem], key=lambda w: (-forms[stem][w], w))
        themes.append({"word": word, "count": len(groups[stem])})
        points = []
        for rid in reversed(included[stem]):
            choices = []
            for row in groups[stem][rid].values():
                kinds = {
                    kind
                    for kind, value in labels[row.id]
                    if value in row.text and not forms[stem].keys().isdisjoint(terms(value))
                }
                kind = next((k for k in ("open_question", "decision", "agreement") if k in kinds), "mention")
                choices.append((kind, row))
            kind, row = max(choices, key=lambda pair: (pair[0] != "mention", pair[1].start))
            points.append(
                {
                    "recording_id": rid,
                    "segment_id": row.id,
                    "start": row.start,
                    "quote": row.text[:800],
                    "kind": kind,
                }
            )
        threads[word] = points
    return {"themes": themes, "threads": threads, "themes_truncated": len(rows) > MAX_ROWS}
