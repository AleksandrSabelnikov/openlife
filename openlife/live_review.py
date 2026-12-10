"""Session-local review. A window is not a canonical transcript segment."""

from uuid import UUID, uuid5

from .intelligence import analyze, fingerprint, opposition_key


class LiveReview:
    def __init__(self, capture: UUID):
        self.capture = capture
        self.pending = {}
        self.seen = {}
        self.previous = {}

    def offer(self, offset: int, segments: list[dict]) -> list[dict]:
        # Only the most recent window can be confirmed. Cap text retained in RAM.
        self.pending.clear()
        offered = []
        for i, segment in enumerate(segments[:64]):
            text = segment["text"][:1500]
            key = str(uuid5(self.capture, f"{offset}:{i}:{fingerprint(text)}"))
            item = {**segment, "text": text, "id": key}
            self.pending[key] = item
            offered.append(item)
        return offered

    def confirm(self, ids: list[str]) -> list[dict]:
        if not ids or len(ids) > 64 or not all(isinstance(k, str) and k in self.pending for k in ids):
            raise ValueError("unknown_window_segment")
        updates = []
        for k in dict.fromkeys(ids):
            item = self.pending.pop(k)
            observations = analyze(item["text"])
            for obs in observations:
                if obs.kind in ("summary", "topic"):
                    continue
                identity = str(uuid5(self.capture, f"{obs.kind}:{fingerprint(obs.value)}"))
                version = self.seen.get(identity, 0) + 1
                self.seen[identity] = version
                updates.append(
                    {
                        "id": identity,
                        "version": version,
                        "kind": obs.kind,
                        "text": obs.value,
                        "state": "proposed",
                        "source": {
                            "window_segment_id": k,
                            "start": item["start"],
                            "end": item["end"],
                            "quote": item["text"],
                        },
                    }
                )
                if obs.polarity in ("negated", "stated"):
                    key = (obs.kind, opposition_key(obs.value))
                    old = self.previous.get(key)
                    source = updates[-1]["source"]
                    if old and old[0] != obs.polarity:
                        updates.append(
                            {
                                **updates[-1],
                                "id": str(uuid5(self.capture, "conflict:" + str(key))),
                                "kind": "contradiction",
                                "related_source": old[1],
                            }
                        )
                    self.previous[key] = (obs.polarity, source)
        return updates
