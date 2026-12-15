"""Bounded-memory decoding; timestamps are relative to each original audio file."""
from collections import deque

import av
import numpy as np


def iter_audio_chunks(path, chunk_seconds=300, sample_rate=16000):
    target = int(chunk_seconds * sample_rate)
    if target <= 0:
        raise ValueError("chunk_seconds must be positive")
    pending = deque()
    buffered = 0
    offset = 0

    def take(count):
        nonlocal buffered, offset
        parts = []
        remaining = count
        while remaining:
            array = pending.popleft()
            selected = min(remaining, len(array))
            parts.append(array[:selected])
            if selected < len(array):
                pending.appendleft(array[selected:])
            remaining -= selected
        buffered -= count
        start = offset / sample_rate
        offset += count
        audio = np.concatenate(parts).astype(np.float32) / 32768.0
        return start, audio

    with av.open(path, mode="r", options={"protocol_whitelist": "file"}) as container:
        resampler = av.audio.resampler.AudioResampler(format="s16", layout="mono", rate=sample_rate)
        for frame in container.decode(audio=0):
            for decoded in resampler.resample(frame):
                array = decoded.to_ndarray().reshape(-1)
                pending.append(array)
                buffered += len(array)
                while buffered >= target:
                    yield take(target)
        for decoded in resampler.resample(None):
            array = decoded.to_ndarray().reshape(-1)
            pending.append(array)
            buffered += len(array)
        while buffered:
            yield take(min(buffered, target))
