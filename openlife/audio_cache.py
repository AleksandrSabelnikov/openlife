"""Single-slot caches for the native speech engines. Desktop sweeps idle slots."""

import threading
from functools import update_wrapper
from time import monotonic

IDLE_SECONDS = 60


class AudioModel:
    def __init__(self, load):
        update_wrapper(self, load)
        self.load = load
        self.lock = threading.Lock()
        self.key = None
        self.model = None
        self.last_used = 0.0

    def __call__(self, *args, **kwargs):
        key = (args, kwargs)
        with self.lock:
            if self.key != key:
                # Drop the old weights before opening a different model or language.
                self.key = self.model = None
                self.model = self.load(*args, **kwargs)
                self.key = key
            self.last_used = monotonic()
            return self.model

    def expire(self, now):
        # Never stall the queue while a live caption request loads weights.
        # In-flight decoders retain their own strong reference until they finish.
        if not self.lock.acquire(blocking=False):
            return
        try:
            if self.key is not None and now - self.last_used >= IDLE_SECONDS:
                self.key = self.model = None
        finally:
            self.lock.release()
