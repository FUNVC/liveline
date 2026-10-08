"""歌声で確認するジョブ。ボーカル分離 → 特徴量 → 立ち上がりと発声区間の検出 → 打った単語ごとの強制アラインメントの順に進める。
最後以外の中間結果は、音源のハッシュごとにキャッシュする。

結果はプロジェクトファイルには書かず、API で返す。画面側の自動保存とバックエンドの書き込みが
競合してプロジェクトが壊れるのを避けるため。
"""

import json
import os
import subprocess
import sys
import threading
import uuid
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from .analysis import check

WORKSPACE = Path(os.environ.get("LIVELINE_WORKSPACE", Path(__file__).resolve().parents[4] / "workspace"))

# 外部コマンドが返らないと、ジョブが実行中のまま残り、以後の確認を始められなくなる。
# CPU だけでボーカル分離をしても十分に終わる長さにする
PROCESS_TIMEOUT_SEC = 60 * 60


class Cancelled(Exception):
    pass


@dataclass
class Job:
    id: str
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


def running() -> Job | None:
    return next((j for j in _jobs.values() if j.status == "running"), None)


def start(audio: Path, audio_sha256: str, lyrics: dict, taps: dict[str, float]) -> Job:
    with _lock:
        if running() is not None:
            raise RuntimeError("別の確認が実行中です")
        # 結果を持ったまま増え続けないよう、終わったジョブは次のジョブを始めるときに消す。
        # 終わってすぐ消すと、画面が結果を取りに来る前に消えてしまう
        _jobs.clear()
        job = Job(id=str(uuid.uuid4()))
        _jobs[job.id] = job
    threading.Thread(target=run, args=(job, audio, audio_sha256, lyrics, taps), daemon=True).start()
    return job


def cancel(job: Job) -> None:
    job.cancel_requested = True
    if job.proc and job.proc.poll() is None:
        job.proc.terminate()


# name はエラーメッセージに出す、何を実行したかの名前
def _run_process(job: Job, name: str, args: list[str], log: Path) -> None:
    if job.cancel_requested:
        raise Cancelled
    with log.open("ab") as f:
        job.proc = subprocess.Popen(args, stdout=f, stderr=subprocess.STDOUT)
        try:
            code = job.proc.wait(timeout=PROCESS_TIMEOUT_SEC)
        except subprocess.TimeoutExpired:
            job.proc.kill()
            job.proc.wait()
            raise RuntimeError(f"{name} が {PROCESS_TIMEOUT_SEC // 60} 分たっても終わりませんでした") from None
    if job.cancel_requested:
        raise Cancelled
    if code != 0:
        tail = "\n".join(log.read_text(errors="replace").splitlines()[-10:])
        raise RuntimeError(f"{name} が失敗しました（終了コード {code}）\n{tail}")


def run(job: Job, audio: Path, audio_sha256: str, lyrics: dict, taps: dict[str, float]) -> None:
    try:
        # 音源のハッシュごとの中間結果。プロジェクトを消しても再利用できる
        cache = WORKSPACE / "cache" / audio_sha256
        cache.mkdir(parents=True, exist_ok=True)
        log = cache / "log.txt"
        vocals, mms, vocal = cache / "vocals.wav", cache / "mms.npz", cache / "vocal.json"
        ml = [sys.executable, "-m", "liveline_backend.analysis.ml"]

        if not vocals.exists():
            job.stage = "ボーカルを分離中"
            source = cache / "input.wav"
            # 音源の中身が concat や HLS の形式でも、別のファイルや URL を読みに行かないよう、プロトコルを file に限る
            _run_process(
                job,
                "ffmpeg",
                ["ffmpeg", "-y", "-protocol_whitelist", "file", "-i", str(audio), "-ar", "44100", "-ac", "2", str(source)],
                log,
            )
            tmp = cache / "vocals.wav.tmp"
            _run_process(job, "ボーカル分離", [*ml, "separate", str(source), str(tmp)], log)
            tmp.replace(vocals)
            source.unlink(missing_ok=True)
        for command, dest, stage, label in (
            ("emission", mms, "歌声の特徴量を計算中", "歌声の特徴量の計算"),
            ("vocal", vocal, "音の立ち上がりを検出中", "音の立ち上がりの検出"),
        ):
            if not dest.exists():
                job.stage = stage
                tmp = dest.with_name(dest.name + ".tmp")
                _run_process(job, label, [*ml, command, str(vocals), str(tmp)], log)
                tmp.replace(dest)

        job.stage = "打った単語の位置を確認中"
        with np.load(mms) as features:
            forced = check.forced_positions(lyrics, taps, features["emission"], float(features["hop_ms"]))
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
