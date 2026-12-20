"""Single offline CPU job. Input contains audio paths and times only, never text."""
from array import array
from collections import defaultdict
import json
import math
from pathlib import Path
import sys

SAMPLE_RATE = 16_000
MAX_SECONDS = 3_600
MAX_INPUT_BYTES = 16 * 1024 * 1024
GAP_SECONDS = 1


class DiarizationError(Exception):
    """Only fixed, non-sensitive error codes travel back to the API."""


def _valid_time(value):
    return type(value) in (float, int) and math.isfinite(value) and value >= 0


def validate(job):
    count, clips = job["numSpeakers"], job["clips"]
    if type(count) is not int or not 0 <= count <= 8:
        raise ValueError("Invalid count")
    if not isinstance(clips, list) or not clips or len(clips) > 1_000:
        raise ValueError("Invalid clips")
    total_seconds, segment_count = 0, 0
    for clip in clips:
        duration = clip["durationSeconds"]
        if not _valid_time(duration) or not duration or not Path(clip["path"]).is_absolute():
            raise ValueError("Invalid clip")
        segments = clip["segments"]
        if not isinstance(segments, list) or not segments:
            raise ValueError("Missing segments")
        total_seconds += duration
        segment_count += len(segments)
        if total_seconds > MAX_SECONDS or segment_count > 100_000:
            raise DiarizationError("TOO_LONG")
        previous = 0
        for seg in segments:
            start, end = seg["startSeconds"], seg["endSeconds"]
            if (not _valid_time(start) or not _valid_time(end)
                    or start < previous - 0.001 or end <= start or end > duration + 0.5):
                raise ValueError("Invalid interval")
            previous = end


def join_audio(clips):
    """Build a bounded timeline using decoded sample offsets, not container metadata."""
    import numpy as np
    from audio_chunks import iter_audio_chunks

    samples = array("f")
    intervals = []
    silent_gap = bytes(GAP_SECONDS * SAMPLE_RATE * 4)
    decoded = 0
    for clip in clips:
        if samples:
            samples.frombytes(silent_gap)
        offset = len(samples) / SAMPLE_RATE
        for _, chunk in iter_audio_chunks(clip["path"], chunk_seconds=15, sample_rate=SAMPLE_RATE):
            decoded += len(chunk)
            if decoded > MAX_SECONDS * SAMPLE_RATE:
                raise DiarizationError("TOO_LONG")
            samples.frombytes(chunk.tobytes())
        end = len(samples) / SAMPLE_RATE
        if end <= offset or abs((end - offset) - clip["durationSeconds"]) > 1:
            raise ValueError("Audio duration mismatch")
        for seg in clip["segments"]:
            intervals.append((offset + seg["startSeconds"], min(end, offset + seg["endSeconds"])))
    return np.frombuffer(samples, dtype=np.float32), intervals


def assign(intervals, turns):
    """Sum distinct speech overlaps per speaker, keeping uncertain intervals blank."""
    labels, index = [], {}
    cursor = 0
    for start, end in intervals:
        while cursor < len(turns) and turns[cursor][1] <= start:
            cursor += 1
        overlap = defaultdict(float)
        last_end = {}
        i = cursor
        while i < len(turns) and turns[i][0] < end:
            a, b, speaker = turns[i]
            left = max(start, a, last_end.get(speaker, start))
            right = min(end, b)
            if right > left:
                overlap[speaker] += right - left
                last_end[speaker] = right
            i += 1
        ranked = sorted(overlap, key=overlap.get, reverse=True)
        # Reject a trace of speech, or a second voice nearly as strong as the first.
        if (not ranked or overlap[ranked[0]] < max(0.10, (end - start) * 0.20)
                or (len(ranked) > 1 and overlap[ranked[1]] >= 0.8 * overlap[ranked[0]])):
            labels.append(None)
            continue
        winner = ranked[0]
        if winner not in index and len(index) == 26:
            raise DiarizationError("FAILED")
        labels.append(index.setdefault(winner, len(index)))
    if not index:
        raise DiarizationError("NO_SPEECH")
    return labels


def diarize(job):
    validate(job)
    directory = Path(job["modelDir"])
    segmentation = directory / "segmentation.onnx"
    embedding = directory / "embedding.onnx"
    if not directory.is_absolute() or not all(path.is_file() for path in (segmentation, embedding)):
        raise DiarizationError("MODEL_MISSING")
    import sherpa_onnx as onnx

    config = onnx.OfflineSpeakerDiarizationConfig(
        segmentation=onnx.OfflineSpeakerSegmentationModelConfig(
            pyannote=onnx.OfflineSpeakerSegmentationPyannoteModelConfig(model=str(segmentation)),
            provider="cpu", num_threads=2,
        ),
        embedding=onnx.SpeakerEmbeddingExtractorConfig(model=str(embedding), provider="cpu", num_threads=2),
        clustering=onnx.FastClusteringConfig(num_clusters=job["numSpeakers"] or -1, threshold=0.5),
        min_duration_on=0.30, min_duration_off=0.45,
    )
    if not config.validate():
        raise DiarizationError("MODEL_MISSING")
    engine = onnx.OfflineSpeakerDiarization(config)
    if engine.sample_rate != SAMPLE_RATE:
        raise ValueError("Incompatible sample rate")
    samples, intervals = join_audio(job["clips"])
    # Exactly one diarization pass keeps the same speaker IDs across all clips.
    result = engine.process(samples)
    turns = [(s.start, s.end, s.speaker) for s in result.sort_by_start_time()]
    return assign(intervals, turns)


def main():
    try:
        from parent_guard import watch_parent
        watch_parent()
        raw = sys.stdin.buffer.readline(MAX_INPUT_BYTES + 1)
        if len(raw) > MAX_INPUT_BYTES:
            raise DiarizationError("TOO_LONG")
        labels = diarize(json.loads(raw.decode("utf-8")))
        print(json.dumps({"labels": labels}, separators=(",", ":")), flush=True)
        return 0
    except DiarizationError as error:
        code = str(error)
    except ImportError:
        code = "DEPENDENCY_MISSING"
    except Exception:
        code = "FAILED"
    print(json.dumps({"error": code}), flush=True)
    return 1


if __name__ == "__main__":
    sys.exit(main())
