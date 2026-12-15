"""One resident model per live session; stdin/stdout bounded JSONL requests."""
import base64
import json
import os
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.stderr.reconfigure(encoding="utf-8")


def emit(value):
    print(json.dumps(value, ensure_ascii=False, allow_nan=False), flush=True)


def read_request():
    line = sys.stdin.buffer.readline(300_001)
    if not line or len(line) > 300_000:
        raise ValueError("Missing or excessive worker request")
    return json.loads(line)


def main():
    from parent_guard import watch_parent
    from gpu_runtime import gpu_dll_directories
    watch_parent()
    init = read_request()
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1", TOKENIZERS_PARALLELISM="false")
    with gpu_dll_directories(init.get("dllDirectory", "")):
        from faster_whisper import WhisperModel
        from live_buffer import LiveBuffer
        model = WhisperModel(str(Path(init["modelPath"]).resolve(strict=True)), device="cuda", compute_type="int8_float16", device_index=0, num_workers=1, local_files_only=True)
        if model.model.device != "cuda" or model.model.compute_type != "int8_float16":
            raise RuntimeError("Unexpected model device/compute type")
        buffer = LiveBuffer()
        emit({"type": "ready"})
        while True:
            request = read_request()
            pcm = base64.b64decode(request["pcm"], validate=True)
            if len(pcm) % 2:
                raise ValueError("Invalid PCM sample width")
            buffer.append(pcm)
            words = []
            if len(buffer.audio):
                segments, _ = model.transcribe(buffer.audio, language="zh", task="transcribe", beam_size=5, vad_filter=False, word_timestamps=True, initial_prompt="以下是繁體中文逐字稿。", condition_on_previous_text=False)
                for segment in segments:
                    words.extend(segment.words or [])
            result = buffer.update(words, final=request["final"])
            emit({"type": "result", **result})
            if request["final"]:
                if read_request().get("type") != "close":
                    raise ValueError("Missing final acknowledgement")
                return


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"{type(error).__name__}: {error}", file=sys.stderr, flush=True)
        emit({"type": "error"})
        sys.exit(1)
