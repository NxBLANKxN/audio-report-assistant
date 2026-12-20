"""Download the pinned CPU models once and verify them before installing."""
import argparse
import hashlib
from pathlib import Path
import shutil
import tarfile
from tempfile import TemporaryDirectory
import urllib.request

BASE = "https://github.com/k2-fsa/sherpa-onnx/releases/download/"
SEGMENTATION = BASE + "speaker-segmentation-models/sherpa-onnx-pyannote-segmentation-3-0.tar.bz2"
# "recongition" is the release tag used upstream.
EMBEDDING = BASE + "speaker-recongition-models/3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx"
ARCHIVE_SHA = "24615ee884c897d9d2ba09bb4d30da6bb1b15e685065962db5b02e76e4996488"
SEGMENTATION_SHA = "220ad67ca923bef2fa91f2390c786097bf305bceb5e261d4af67b38e938e1079"
EMBEDDING_SHA = "f1ee61be04000b50392a63442e5dd9feaea7e81dddd494d3647cf1c3d88a1498"
DEFAULT_DIR = Path(__file__).resolve().parents[1] / "data" / "models" / "diarization"


def matches(path, digest):
    if not path.is_file():
        return False
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest() == digest


def download(url, output, expected_sha):
    print(f"下載 {output.name}", flush=True)
    req = urllib.request.Request(url, headers={"User-Agent": "audio-report-assistant-setup/1.0"})
    with urllib.request.urlopen(req, timeout=90) as response, output.open("wb") as f:
        while chunk := response.read(1024 * 1024):
            if f.tell() + len(chunk) > 64 * 1024 * 1024:
                raise ValueError("下載檔案大小異常")
            f.write(chunk)
    if not matches(output, expected_sha):
        raise ValueError(f"{output.name} 的 SHA-256 不符，已停止安裝")


def install(directory):
    directory.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=directory) as temp:
        staging = Path(temp)
        segment = directory / "segmentation.onnx"
        embedding = directory / "embedding.onnx"
        if not matches(segment, SEGMENTATION_SHA):
            archive = staging / "segmentation.tar.bz2"
            download(SEGMENTATION, archive, ARCHIVE_SHA)
            with tarfile.open(archive, "r:bz2") as tar:
                for name, filename in (("model.onnx", segment.name), ("LICENSE", "segmentation.LICENSE")):
                    member = tar.getmember(f"sherpa-onnx-pyannote-segmentation-3-0/{name}")
                    if not member.isfile():
                        raise ValueError("模型封存檔格式錯誤")
                    with tar.extractfile(member) as source, (staging / filename).open("wb") as target:
                        shutil.copyfileobj(source, target)
            if not matches(staging / segment.name, SEGMENTATION_SHA):
                raise ValueError("分段模型驗證失敗")
        if not matches(embedding, EMBEDDING_SHA):
            download(EMBEDDING, staging / embedding.name, EMBEDDING_SHA)
        for filename in (segment.name, "segmentation.LICENSE", embedding.name):
            source = staging / filename
            if source.is_file():
                source.replace(directory / filename)
    print(f"兩個講者模型均已驗證，位置為 {directory}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-dir", type=Path, default=DEFAULT_DIR)
    try:
        install(parser.parse_args().model_dir.resolve())
    except (OSError, ValueError, KeyError, tarfile.TarError) as exc:
        raise SystemExit(f"講者模型安裝失敗，請確認網路和目錄權限後再試。{exc}")
