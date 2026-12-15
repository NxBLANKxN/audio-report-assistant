"""Bounded rolling audio with word timestamps separating stable and tentative text."""
import numpy as np

RATE = 16000


class LiveBuffer:
    def __init__(self):
        self.audio = np.empty(0, dtype=np.float32)
        self.offset = 0
        self.total_samples = 0
        self.committed_end = 0.0

    def append(self, pcm):
        samples = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768.0
        if len(samples) > RATE * 5:
            raise ValueError("PCM packet exceeds five seconds")
        self.audio = np.concatenate((self.audio, samples))
        self.total_samples += len(samples)
        # Retain at most 25 seconds even if speech/silence yields no stable words.
        if len(self.audio) > RATE * 25:
            remove = len(self.audio) - RATE * 25
            self.audio = self.audio[remove:].copy()
            self.offset += remove

    def update(self, words, final=False):
        end = self.total_samples / RATE
        cutoff = end if final else max(0, end - 3)
        confirmed, provisional = [], []
        previous = self.committed_end
        for word in words:
            start = max(previous, self.offset / RATE + word.start)
            finish = min(end, self.offset / RATE + word.end)
            # Overlap only supplies context; never emit words already committed.
            if self.offset / RATE + word.start < self.committed_end - 0.02 or finish <= start or not word.word.strip():
                continue
            item = {"startSeconds": start, "endSeconds": finish, "text": word.word}
            if finish <= cutoff:
                confirmed.append(item)
            else:
                provisional.append(item)
            previous = finish
        if confirmed:
            self.committed_end = confirmed[-1]["endSeconds"]
        # Keep two seconds before the stable boundary to aid recognition context.
        discard_until = max(self.offset, int(max(self.committed_end - 2, end - 20) * RATE))
        remove = min(len(self.audio), discard_until - self.offset)
        self.audio = self.audio[remove:].copy()
        self.offset += remove
        return {"confirmed": self.group(confirmed), "provisional": self.group(provisional), "samples": self.total_samples}

    @staticmethod
    def group(words):
        result = []
        for word in words:
            if result and word["startSeconds"] - result[-1]["endSeconds"] < 1 and word["endSeconds"] - result[-1]["startSeconds"] <= 6 and not result[-1]["text"].rstrip().endswith(tuple("。！？.!?")):
                result[-1]["text"] += word["text"]
                result[-1]["endSeconds"] = word["endSeconds"]
            else:
                result.append(dict(word))
        return result
