"""歌声で確認するジョブ。ボーカル分離 → 特徴量 → 立ち上がりと発声区間の検出 → 打った単語ごとの強制アラインメントの順に進める。
最後以外の中間結果は、音源のハッシュごとにキャッシュする。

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

from . import storage
from .analysis import check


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


def start(project_id: str, taps: dict[str, float]) -> Job:
    with _lock:
        if any(j.status == "running" for j in _jobs.values()):
            raise RuntimeError("別の確認が実行中です")
        job = Job(id=str(uuid.uuid4()), project_id=project_id)
        _jobs[job.id] = job
    threading.Thread(target=run, args=(job, taps), daemon=True).start()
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


def run(job: Job, taps: dict[str, float]) -> None:
    try:
        project = storage.read_project(job.project_id)
        if not project.get("audio") or not project.get("lyrics"):
            raise RuntimeError("音源と歌詞を取り込んでから実行してください")
        audio = storage.project_dir(job.project_id) / project["audio"]["path"]
        cache = storage.cache_dir(project["audio"]["sha256"])
        cache.mkdir(parents=True, exist_ok=True)
        log = cache / "log.txt"
        vocals, mms, vocal = cache / "vocals.wav", cache / "mms.npz", cache / "vocal.json"
        ml = [sys.executable, "-m", "textalive_backend.analysis.ml"]

        if not vocals.exists():
            job.stage = "ボーカルを分離中"
            source = cache / "input.wav"
            _run_process(job, ["ffmpeg", "-y", "-i", str(audio), "-ar", "44100", "-ac", "2", str(source)], log)
            tmp = cache / "vocals.wav.tmp"
            _run_process(job, [*ml, "separate", str(source), str(tmp)], log)
            tmp.replace(vocals)
            source.unlink(missing_ok=True)
        for name, dest, stage in (
            ("emission", mms, "歌声の特徴量を計算中"),
            ("vocal", vocal, "音の立ち上がりを検出中"),
        ):
            if not dest.exists():
                job.stage = stage
                tmp = dest.with_name(dest.name + ".tmp")
                _run_process(job, [*ml, name, str(vocals), str(tmp)], log)
                tmp.replace(dest)

        job.stage = "打った単語の位置を確認中"
        with np.load(mms) as features:
            forced = check.forced_positions(project["lyrics"], taps, features["emission"], float(features["hop_ms"]))
        if job.cancel_requested:
            raise Cancelled
        job.result = {**json.loads(vocal.read_text(encoding="utf-8")), "forced": forced}
        job.status = "done"
    except Cancelled:
        job.status = "cancelled"
    except Exception as e:  # noqa: BLE001 失敗は画面に表示するため、種類を問わず受ける
        job.status, job.error = "failed", str(e)
    finally:
        job.stage = ""
