"""Short-lived speaker clusters for one owner's recording, never enrolled as profiles."""

import asyncio
from uuid import uuid4

from .diarization import diarizer, speaker_for
from .voice import inference, signature


def describe(path, segments):
    with inference:
        detector = diarizer()
        if not detector:
            return [], {}
        turns = detector.speakers(path)
    labels = [speaker_for(s["start"], s["end"], turns) for s in segments]
    vectors = {}
    for label in dict.fromkeys(labels):
        if not label:
            continue
        intervals = [(a, b) for a, b, name in turns if name == label]
        try:
            _, vectors[label] = signature(path, intervals, preview=True)
        except ValueError:
            continue
    return labels, vectors


def identify(known, candidates):
    matches = {}
    for label, vector in candidates.items():
        scores = sorted(((float(ref @ vector), key) for key, ref in known.items()), reverse=True)
        if scores and scores[0][0] >= 0.62:
            score, key = scores[0]
            if key in matches.values() or (len(scores) > 1 and score - scores[1][0] < 0.1):
                continue
            matches[label] = key
        elif len(known) < 12 and (not scores or scores[0][0] < 0.45):
            key = uuid4().hex
            known[key] = vector
            matches[label] = key
    return matches


# Accessed on the API event loop only. A dropped client cannot retain voices indefinitely.
_sessions = {}


def forget(key):
    state = _sessions.pop(key, None)
    if state:
        state[1].cancel()


def annotate(key, segments, labels, vectors):
    if not vectors:
        return
    state = _sessions.get(key)
    if not state and len(_sessions) >= 128:
        return
    known = state[0] if state else {}
    forget(key)
    _sessions[key] = known, asyncio.get_running_loop().call_later(120, forget, key)
    matches = identify(known, vectors)
    for segment, label in zip(segments, labels, strict=True):
        if label in matches:
            segment["speaker"] = matches[label]
