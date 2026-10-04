"""AI 補正のジョブ。ボーカル分離 → 文字起こし → 整列の順に進め、中間結果は音源のハッシュごとにキャッシュする。

結果はプロジェクトファイルには書かず、API で返す。画面側の自動保存とバックエンドの書き込みが
競合してプロジェクトが壊れるのを避けるため。
"""

import json
import subprocess
import sys
import threading
import uuid
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import soundfile

from . import storage
from .align import VOCAL_HOP_MS, WhisperWord, align


class Cancelled(Exception):
    pass


@dataclass
class Job:
    id: str
    project_id: str
    stage: str = "待機中"
    status: str = "running"  # running / done / failed / cancelled
    error: str | None = None
    result: dict | None = None
    cancel_requested: bool = False
    proc: subprocess.Popen | None = field(default=None, repr=False)


_jobs: dict[str, Job] = {}
_lock = threading.Lock()


def get(job_id: str) -> Job | None:
    return _jobs.get(job_id)


def start(project_id: str, bias_ms: int) -> Job:
    with _lock:
        if any(j.status == "running" for j in _jobs.values()):
            raise RuntimeError("別の AI 補正が実行中です")
        job = Job(id=str(uuid.uuid4()), project_id=project_id)
        _jobs[job.id] = job
    threading.Thread(target=run, args=(job, bias_ms), daemon=True).start()
    return job


def cancel(job: Job) -> None:
    job.cancel_requested = True
    if job.proc and job.proc.poll() is None:
        job.proc.terminate()


def _run_process(job: Job, args: list[str], log: Path) -> None:
    if job.cancel_requested:
        raise Cancelled
    with log.open("ab") as f:
        job.proc = subprocess.Popen(args, stdout=f, stderr=subprocess.STDOUT)
        code = job.proc.wait()
    if job.cancel_requested:
        raise Cancelled
    if code != 0:
        tail = "\n".join(log.read_text(errors="replace").splitlines()[-10:])
        raise RuntimeError(f"{args[2]} が失敗しました（終了コード {code}）\n{tail}")


def _vocal_activity(vocals: Path) -> np.ndarray:
    """10ms ごとに、ボーカルが出ているかどうか。全体の音量の上位 40% の下限から 12dB 以内を発声とみなす。"""
    samples, rate = soundfile.read(vocals)
    if samples.ndim > 1:
        samples = samples.mean(axis=1)
    hop = int(rate * VOCAL_HOP_MS / 1000)
    frames = samples[: len(samples) // hop * hop].reshape(-1, hop)
    db = 20 * np.log10(np.sqrt((frames**2).mean(axis=1)) + 1e-6)
    return db > np.percentile(db, 60) - 12


def run(job: Job, bias_ms: int) -> None:
    try:
        project = storage.read_project(job.project_id)
        if not project.get("audio") or not project.get("lyrics") or not project.get("timings"):
            raise RuntimeError("音源と歌詞を取り込んでから実行してください")
        if "original" not in project["timings"]:
            raise RuntimeError("TextAlive の原本がない歌詞の AI 補正には対応していません")
        audio = storage.project_dir(job.project_id) / project["audio"]["path"]
        cache = storage.cache_dir(project["audio"]["sha256"])
        cache.mkdir(parents=True, exist_ok=True)
        log = cache / "log.txt"
        vocals, whisper_json = cache / "vocals.wav", cache / "whisper.json"
        ml = [sys.executable, "-m", "textalive_backend.ml"]

        if not vocals.exists():
            job.stage = "ボーカルを分離中"
            source = cache / "input.wav"
            _run_process(job, ["ffmpeg", "-y", "-i", str(audio), "-ar", "44100", "-ac", "2", str(source)], log)
            tmp = cache / "vocals.wav.tmp"
            _run_process(job, [*ml, "separate", str(source), str(tmp)], log)
            tmp.replace(vocals)
            source.unlink(missing_ok=True)
        if not whisper_json.exists():
            job.stage = "歌詞を認識中"
            tmp = cache / "whisper.json.tmp"
            _run_process(job, [*ml, "transcribe", str(vocals), str(tmp)], log)
            tmp.replace(whisper_json)

        job.stage = "整列中"
        words = [
            WhisperWord(w["w"], w["s"] * 1000, w["e"] * 1000, w["p"] or 0.0)
            for w in json.loads(whisper_json.read_text(encoding="utf-8"))["words"]
        ]
        timings = project["timings"]
        result = align(
            project["lyrics"], timings["original"], timings["confirmed"], words, bias_ms, _vocal_activity(vocals)
        )
        job.result = {
            "candidate": result.candidate,
            "confidence": result.confidence,
            "estimated": {"offsetMs": result.offset_ms, "scale": result.scale},
            "biasMs": bias_ms,
            "matched": result.matched,
            "words": result.words,
        }
        job.status = "done"
    except Cancelled:
        job.status = "cancelled"
    except Exception as e:  # noqa: BLE001 失敗は画面に表示するため、種類を問わず受ける
        job.status, job.error = "failed", str(e)
    finally:
        job.stage = ""
