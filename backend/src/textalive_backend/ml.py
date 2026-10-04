"""重い処理（ボーカル分離、文字起こし）。

メモリを確実に解放し、取り消しでプロセスごと止められるよう、バックエンド本体とは別のプロセスで動かす。
使い方:
  python -m textalive_backend.ml separate <入力音声> <出力 wav>
  python -m textalive_backend.ml transcribe <ボーカル wav> <出力 json>
  python -m textalive_backend.ml emission <ボーカル wav> <出力 npz>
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
    from torchaudio.pipelines import MMS_FA

    get_model("htdemucs")
    snapshot_download(WHISPER_MODEL)
    MMS_FA.get_model(with_star=False)


def emission(vocals: Path, dest: Path) -> None:
    """MMS の強制アラインメントに使う、フレームごとの文字の対数確率と、フレームの間隔（ms）を保存する。"""
    import numpy as np
    import soundfile
    import torch
    from torchaudio.functional import resample
    from torchaudio.pipelines import MMS_FA

    # 取得済みのモデルだけを使い、ネットワークに出ない。torchaudio は torch hub のキャッシュに model.pt として置く
    if not (Path(torch.hub.get_dir()) / "checkpoints" / "model.pt").exists():
        sys.exit("MMS のモデルが未取得です。`task models` で取得してください")

    samples, rate = soundfile.read(vocals, dtype="float32")
    wave = torch.from_numpy(samples.mean(axis=1) if samples.ndim > 1 else samples)
    wave = resample(wave, rate, MMS_FA.sample_rate)[None]
    model = MMS_FA.get_model(with_star=False).eval()
    with torch.inference_mode():
        out, _ = model(wave)
    log_probs = torch.log_softmax(out, dim=-1)[0].numpy()
    hop_ms = wave.shape[1] / MMS_FA.sample_rate * 1000 / len(log_probs)
    with dest.open("wb") as f:
        np.savez(f, emission=log_probs, hop_ms=hop_ms)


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
        {"separate": separate, "transcribe": transcribe, "emission": emission}[command](Path(first), Path(second))
