"""重い処理（ボーカル分離、文字起こし）。

メモリを確実に解放し、取り消しでプロセスごと止められるよう、バックエンド本体とは別のプロセスで動かす。
使い方:
  python -m textalive_backend.ml separate <入力音声> <出力 wav>
  python -m textalive_backend.ml transcribe <ボーカル wav> <出力 json>
  python -m textalive_backend.ml prefetch    （モデルを先に取得する）

モデルは初回だけ取得し、以降はネットワークなしで動く。
"""

import json
import shutil
import sys
import tempfile
from pathlib import Path

WHISPER_MODEL = "mlx-community/whisper-large-v3-mlx"


def separate(source: Path, dest: Path) -> None:
    from demucs.separate import main as demucs_main

    with tempfile.TemporaryDirectory() as out:
        demucs_main(["-d", "mps", "--two-stems", "vocals", "-n", "htdemucs", "-o", out, str(source)])
        shutil.copyfile(Path(out) / "htdemucs" / source.stem / "vocals.wav", dest)


def prefetch() -> None:
    from demucs.pretrained import get_model
    from huggingface_hub import snapshot_download

    get_model("htdemucs")
    snapshot_download(WHISPER_MODEL)


def transcribe(vocals: Path, dest: Path) -> None:
    import mlx_whisper
    from huggingface_hub import snapshot_download
    from huggingface_hub.errors import LocalEntryNotFoundError

    # 取得済みのモデルだけを使い、ネットワークに出ない。未取得なら取得方法を示して止まる
    try:
        model = snapshot_download(WHISPER_MODEL, local_files_only=True)
    except LocalEntryNotFoundError:
        sys.exit("Whisper のモデルが未取得です。`task models` で取得してください")

    result = mlx_whisper.transcribe(
        str(vocals),
        path_or_hf_repo=model,
        language="ja",
        word_timestamps=True,
        condition_on_previous_text=False,
    )
    words = [
        {"w": w["word"], "s": w["start"], "e": w["end"], "p": w.get("probability")}
        for segment in result["segments"]
        for w in segment["words"]
    ]
    dest.write_text(json.dumps({"words": words}, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    if sys.argv[1] == "prefetch":
        prefetch()
    else:
        command, first, second = sys.argv[1:4]
        {"separate": separate, "transcribe": transcribe}[command](Path(first), Path(second))
