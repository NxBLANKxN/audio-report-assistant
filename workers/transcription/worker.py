"""One job per process, JSONL over stdin/stdout; never accesses the database."""
import json
import os
from pathlib import Path
import sys

sys.stdout.reconfigure(encoding="utf-8")
sys.stderr.reconfigure(encoding="utf-8")


def emit(event):
    print(json.dumps(event, ensure_ascii=False, allow_nan=False), flush=True)


def main():
    from parent_guard import watch_parent
    watch_parent()
    line = sys.stdin.buffer.readline(1_048_577)
    if len(line) > 1_048_576:
        raise ValueError("Worker input too large")
    request = json.loads(line)
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
    os.environ["TOKENIZERS_PARALLELISM"] = "false"
    from gpu_runtime import gpu_dll_directories
    with gpu_dll_directories(request.get("dllDirectory", "")):
        transcribe(request)


def transcribe(request):
    from faster_whisper import WhisperModel
    from audio_chunks import iter_audio_chunks
    model_path = Path(request["modelPath"]).resolve(strict=True)
    emit({"type": "progress", "progress": 0.0})
    model = WhisperModel(str(model_path), device="cuda", compute_type="int8_float16", device_index=0, num_workers=1, local_files_only=True)
    if model.model.device != "cuda" or model.model.compute_type != "int8_float16":
        raise RuntimeError("Unexpected model device/compute type")
    total = sum(clip["durationSeconds"] for clip in request["clips"])
    finished = 0.0
    languages = set()
    for clip in request["clips"]:
        language = "zh" if request["language"] == "zh" else None
        for offset, audio in iter_audio_chunks(clip["path"], chunk_seconds=300):
            generated, info = model.transcribe(audio, language=language, task="transcribe", beam_size=5, vad_filter=False, initial_prompt="以下是繁體中文逐字稿。" if language == "zh" else None)
            language = info.language
            languages.add(info.language)
            previous_end = offset
            for segment in generated:
                text = segment.text.strip()
                begin = max(previous_end, offset + segment.start)
                end = min(clip["durationSeconds"], offset + segment.end)
                if text and end > begin:
                    emit({"type": "segment", "segment": {"audioId": clip["id"], "audioName": clip["name"], "startSeconds": begin, "endSeconds": end, "text": text, "speaker": None}})
                    previous_end = end
                emit({"type": "progress", "progress": min(0.99, (finished + min(clip["durationSeconds"], offset + segment.end)) / total)})
            del generated, audio
        finished += clip["durationSeconds"]
        emit({"type": "progress", "progress": min(0.99, finished / total)})
    emit({"type": "done", "language": next(iter(languages)) if len(languages) == 1 else None})


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"{type(error).__name__}: {error}", file=sys.stderr, flush=True)
        emit({"type": "error", "message": "GPU 轉錄失敗，請確認模型、Python 套件、CUDA DLL 設定與可用顯存。"})
        sys.exit(1)
