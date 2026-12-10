"""Optional model ranking. Only allowlisted categorical features leave the process."""

import json
import time

from .llm import ProviderError, completions

KINDS = frozenset(
    {
        "decision",
        "agreement",
        "deadline",
        "project",
        "person",
        "open_question",
        "task",
        "risk",
        "commitment",
        "recommendation",
        "contradiction",
        "moment",
    }
)


class PriorityWindow:
    def __init__(self):
        self.pending = {}
        self.last_call = None
        self.calls = 0

    def update(self, items):
        for item in items:
            if item["kind"] in KINDS:
                self.pending[item["id"]] = item
        while len(self.pending) > 24:
            del self.pending[next(iter(self.pending))]

    def batch(self):
        now = time.monotonic()
        if (
            len(self.pending) < 3
            or self.calls >= 4
            or (self.last_call is not None and now - self.last_call < 30)
        ):
            return []
        self.last_call = now
        self.calls += 1
        batch = list(self.pending.values())
        self.pending.clear()
        return batch


async def prioritize(items):
    features = [{"index": n, "kind": item["kind"]} for n, item in enumerate(items) if item["kind"] in KINDS]
    system = (
        "Prioritize up to three actionable confirmed speech signals. Prefer deadlines, risks and "
        'decisions to mentions. Return only {"indices":[integers]}. Never invent indices.'
    )
    result = ""
    async for event in completions(system, {"signals": features}):
        if event.kind == "delta":
            result += event.text
        if len(result) > 512:
            raise ProviderError("invalid_priority")
    try:
        indices = json.loads(result)["indices"]
        allowed = {f["index"] for f in features}
        if (
            not isinstance(indices, list)
            or len(indices) > 3
            or any(type(i) is not int or i not in allowed for i in indices)
            or len(set(indices)) != len(indices)
        ):
            raise ValueError
    except (ValueError, KeyError, TypeError):
        raise ProviderError("invalid_priority") from None
    return [items[i]["id"] for i in indices]
