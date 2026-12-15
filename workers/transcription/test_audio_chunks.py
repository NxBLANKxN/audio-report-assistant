"""Synthetic audio only; no model or user recording is accessed."""
from pathlib import Path
import tempfile
import unittest
import wave

import numpy as np

from audio_chunks import iter_audio_chunks


class AudioChunkTests(unittest.TestCase):
    def setUp(self):
        root = Path(__file__).resolve().parents[2] / "test-results" / "python-audio"
        root.mkdir(parents=True, exist_ok=True)
        self.temporary = tempfile.TemporaryDirectory(prefix="decode-", dir=root)
        self.addCleanup(self.temporary.cleanup)
        self.path = Path(self.temporary.name) / "audio.wav"

    def write_audio(self, seconds=5, channels=1, rate=48000):
        mono = (np.sin(np.arange(rate * seconds) * 2 * np.pi * 440 / rate) * 8000).astype("<i2")
        samples = mono if channels == 1 else np.column_stack([mono] * channels).reshape(-1)
        with wave.open(str(self.path), "wb") as output:
            output.setnchannels(channels)
            output.setsampwidth(2)
            output.setframerate(rate)
            output.writeframes(samples.tobytes())

    def test_stereo_resample_and_chunk_offsets_preserve_duration(self):
        self.write_audio(channels=2)
        chunks = list(iter_audio_chunks(str(self.path), chunk_seconds=2))
        self.assertEqual([offset for offset, _ in chunks], [0, 2, 4])
        self.assertEqual([len(audio) for _, audio in chunks], [32000, 32000, 16000])
        for _, audio in chunks:
            self.assertEqual(audio.dtype, np.float32)
            self.assertEqual(audio.ndim, 1)
            self.assertLessEqual(float(np.max(np.abs(audio))), 1)

    def test_small_windows_bound_each_decoded_chunk(self):
        self.write_audio(seconds=2, rate=44100)
        count = 0
        samples = 0
        for offset, audio in iter_audio_chunks(str(self.path), chunk_seconds=0.125):
            self.assertLessEqual(len(audio), 2000)
            self.assertAlmostEqual(offset, samples / 16000)
            count += 1
            samples += len(audio)
        self.assertEqual(samples, 32000)
        self.assertEqual(count, 16)

    def test_invalid_window_rejected_and_corrupt_media_fails(self):
        self.write_audio(seconds=1)
        with self.assertRaises(ValueError):
            list(iter_audio_chunks(str(self.path), chunk_seconds=0))
        self.path.write_bytes(b"invalid media")
        with self.assertRaises(Exception):
            list(iter_audio_chunks(str(self.path)))


if __name__ == "__main__":
    unittest.main()
