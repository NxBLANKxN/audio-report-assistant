"""No model downloads. Set SPEAKER_MODEL_DIR to also run the real CPU speech test."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
import wave

import diarize


def clip(path, duration):
    return {"path": str(path), "durationSeconds": duration,
            "segments": [{"startSeconds": 0, "endSeconds": duration}]}


class SpeakerTests(unittest.TestCase):
    def test_order_is_first_appearance_and_reuse_is_global(self):
        intervals = [(0, 1), (1, 2), (4, 6), (8, 10)]
        turns = [(0, 0.6, 42), (0.6, 1, 42), (1.1, 2, 0), (4, 5, 42), (8, 10, 0)]
        self.assertEqual(diarize.assign(intervals, turns), [0, 1, 0, 1])

    def test_weak_overlaps_ties_and_silence_are_unassigned(self):
        intervals = [(0, 1), (1, 2), (2, 4), (4, 5), (5, 6)]
        turns = [(0, 0.75, 1), (0.7, 1, 0), (1, 1.09, 1),
                 (2, 3.1, 0), (3, 4, 1), (4, 5, 0), (4, 5, 1)]
        self.assertEqual(diarize.assign(intervals, turns), [0, None, None, None, None])

    def test_overlap_per_speaker_is_not_double_counted(self):
        intervals = [(0, 2), (2, 3)]
        turns = [(0, 0.8, 4), (0.02, 0.8, 4), (0.8, 2, 8), (2, 3, 4)]
        self.assertEqual(diarize.assign(intervals, turns), [0, 1])

    def test_empty_turns_fail_explicitly(self):
        with self.assertRaisesRegex(diarize.DiarizationError, "NO_SPEECH"):
            diarize.assign([(0, 2)], [])

    def test_duration_limit_across_clips(self):
        job = {"numSpeakers": 0, "clips": [clip(__file__, 1801), clip(__file__, 1800)]}
        with self.assertRaisesRegex(diarize.DiarizationError, "TOO_LONG"):
            diarize.validate(job)

    def test_bad_num_speakers_and_intervals(self):
        for count in [-1, True, 9, 1.2]:
            with self.assertRaises(ValueError):
                diarize.validate({"numSpeakers": count, "clips": [clip(__file__, 2)]})
        item = clip(__file__, 2)
        item["segments"][0]["endSeconds"] = float("nan")
        with self.assertRaises(ValueError):
            diarize.validate({"numSpeakers": 2, "clips": [item]})

    def test_decode_offsets_follow_samples_and_separate_files(self):
        with TemporaryDirectory() as tmp:
            source = Path(tmp) / "short.audio"
            with wave.open(str(source), "wb") as w:
                w.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
                w.writeframes(bytes(32000))
            data, spans = diarize.join_audio([clip(source, 1.1), clip(source, 1)])
            self.assertEqual(len(data), 48000)
            self.assertEqual(spans, [(0, 1), (2, 3)])

    def test_failure_output_never_contains_source_paths(self):
        with TemporaryDirectory() as tmp:
            payload = {"modelDir": tmp, "numSpeakers": 0, "clips": [clip(Path(tmp) / "private.wav", 1)]}
            result = subprocess.run([sys.executable, "-B", str(Path(diarize.__file__))],
                                    input=json.dumps(payload), capture_output=True, text=True, timeout=30)
            self.assertEqual(result.returncode, 1)
            self.assertEqual(json.loads(result.stdout), {"error": "MODEL_MISSING"})
            self.assertNotIn(tmp, result.stdout + result.stderr)

    @unittest.skipUnless(os.getenv("SPEAKER_MODEL_DIR") and shutil.which("ffmpeg"),
                         "Set SPEAKER_MODEL_DIR and install FFmpeg with Flite to exercise real models")
    def test_real_two_speakers_three_clips(self):
        examples = [
            ("slt", "The meeting will start next Monday and the team will discuss the new schedule for next year"),
            ("rms", "Please remember to send the final agenda and meeting notes to your colleagues after lunch today"),
            ("slt", "We will schedule another presentation next Friday and I will prepare the final document myself"),
        ]
        with TemporaryDirectory() as tmp:
            clips = []
            for i, (voice, text) in enumerate(examples):
                path = Path(tmp) / f"{i}.wav"
                subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i",
                                f"flite=text='{text}':voice={voice}", "-ar", "16000", "-ac", "1", str(path)],
                               check=True, timeout=60)
                with wave.open(str(path), "rb") as w:
                    clips.append(clip(path, w.getnframes() / w.getframerate()))
            job = {"modelDir": str(Path(os.environ["SPEAKER_MODEL_DIR"]).resolve()),
                   "numSpeakers": 0, "clips": clips}
            self.assertEqual(diarize.diarize(job), [0, 1, 0])


if __name__ == "__main__":
    unittest.main()
