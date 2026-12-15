from types import SimpleNamespace
import unittest

from live_buffer import LiveBuffer, RATE


def word(start, end, text):
    return SimpleNamespace(start=start, end=end, word=text)


class LiveBufferTests(unittest.TestCase):
    def test_stable_and_tentative_words_and_final_tail(self):
        buffer = LiveBuffer()
        buffer.append(bytes(RATE * 5 * 2))
        first = buffer.update([word(1, 2, "你好"), word(3, 4, "暫定")])
        self.assertEqual(first["confirmed"][0]["text"], "你好")
        self.assertEqual(first["provisional"][0]["text"], "暫定")
        buffer.append(bytes(RATE * 5 * 2))
        second = buffer.update([word(1, 2, "你好"), word(3, 4, "已修正"), word(8, 9, "尾段")])
        self.assertEqual(second["confirmed"][0]["text"], "已修正")
        self.assertEqual(second["provisional"][0]["text"], "尾段")
        # Offset is now two seconds; word timestamps are relative to that window.
        last = buffer.update([word(6, 7, "尾段")], final=True)
        self.assertEqual(last["confirmed"][0]["startSeconds"], 8)
        self.assertEqual(last["provisional"], [])

    def test_long_silence_memory_is_bounded_and_total_time_survives(self):
        buffer = LiveBuffer()
        for _ in range(100):
            buffer.append(bytes(RATE * 5 * 2))
            buffer.update([])
            self.assertLessEqual(len(buffer.audio), RATE * 20)
        self.assertEqual(buffer.total_samples / RATE, 500)
        result = buffer.update([word(1, 2, "後來的聲音")], final=True)
        self.assertGreaterEqual(result["confirmed"][0]["startSeconds"], 480)

    def test_packet_limit_and_sentence_grouping(self):
        buffer = LiveBuffer()
        with self.assertRaises(ValueError):
            buffer.append(bytes(RATE * 6 * 2))
        buffer.append(bytes(RATE * 5 * 2))
        result = buffer.update([word(0, 1, "Hello"), word(1, 2, " world."), word(3, 4, "下一句")], final=True)
        self.assertEqual([item["text"] for item in result["confirmed"]], ["Hello world.", "下一句"])
