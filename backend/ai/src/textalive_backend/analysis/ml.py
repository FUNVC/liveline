"""重い処理（ボーカル分離、特徴量の計算、立ち上がりの検出）。

メモリを確実に解放し、取り消しでプロセスごと止められるよう、バックエンド本体とは別のプロセスで動かす。
使い方:
  python -m textalive_backend.analysis.ml separate <入力音声> <出力 wav>
  python -m textalive_backend.analysis.ml emission <ボーカル wav> <出力 npz>
  python -m textalive_backend.analysis.ml vocal <ボーカル wav> <出力 json>
  python -m textalive_backend.analysis.ml prefetch    （モデルを先に取得する）

モデルは初回だけ取得し、以降はネットワークなしで動く。
"""

import shutil
import sys
import tempfile
from pathlib import Path


def device(*, mps: bool) -> str:
    """CUDA があれば CUDA。なければ CPU（mps=True の処理は Apple Silicon の GPU も使う）。"""
    import torch

    if torch.cuda.is_available():
        return "cuda"
    return "mps" if mps and torch.backends.mps.is_available() else "cpu"


def separate(source: Path, dest: Path) -> None:
    from demucs.separate import main as demucs_main

    with tempfile.TemporaryDirectory() as out:
        demucs_main(["-d", device(mps=True), "--two-stems", "vocals", "-n", "htdemucs", "-o", out, str(source)])
        shutil.copyfile(Path(out) / "htdemucs" / source.stem / "vocals.wav", dest)


def prefetch() -> None:
    # 行の内容と、モデルの取得中に出る進捗（NN%）を、デスクトップアプリが取得の画面に表示する
    from demucs.pretrained import get_model
    from torchaudio.pipelines import MMS_FA

    print("ボーカル分離のモデルを取得中", flush=True)
    get_model("htdemucs")
    print("歌声の特徴量のモデルを取得中", flush=True)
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
    dev = device(mps=False)
    model = MMS_FA.get_model(with_star=False).to(dev).eval()
    with torch.inference_mode():
        out, _ = model(wave.to(dev))
    log_probs = torch.log_softmax(out, dim=-1)[0].cpu().numpy()
    hop_ms = wave.shape[1] / MMS_FA.sample_rate * 1000 / len(log_probs)
    with dest.open("wb") as f:
        np.savez(f, emission=log_probs, hop_ms=hop_ms)


def vocal(vocals: Path, dest: Path) -> None:
    from .vocal import detect

    detect(vocals, dest)


if __name__ == "__main__":
    if sys.argv[1] == "prefetch":
        prefetch()
    else:
        command, first, second = sys.argv[1:4]
        {"separate": separate, "emission": emission, "vocal": vocal}[command](Path(first), Path(second))
