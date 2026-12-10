"""Choose bounded provisional ASR windows. Low energy is a cut point, never a deletion."""

import sys
from array import array

SECOND = 32000
FRAME = 640  # 20 ms of PCM16LE


class WindowClock:
    def __init__(self):
        self.start = 0
        self.probe = 4 * SECOND

    def pop(self, pcm):
        while len(pcm) >= self.probe:
            end = self.probe
            samples = array("h")
            samples.frombytes(memoryview(pcm)[self.start : end])
            if sys.byteorder != "little":
                samples.byteswap()
            powers = [sum(x * x for x in samples[i : i + 320]) // 320 for i in range(0, len(samples), 320)]
            # A quiet *relative* to local speech, sustained for 160 ms.
            threshold = max(1, max(powers) // 500)
            run = 0
            cut = None
            for idx, power in enumerate(powers):
                run = run + 1 if power <= threshold else 0
                if run >= 8 and idx >= 99:
                    cut = self.start + (idx + 1) * FRAME
            if cut is None and end - self.start < 8 * SECOND:
                self.probe += SECOND
                continue
            old = self.start
            self.start = cut if cut is not None else end
            self.probe = self.start + 4 * SECOND
            return old, self.start
        return None
