import subprocess
import time

import pytest
from fastapi.testclient import TestClient

from liveline_backend import app as app_module
from liveline_backend import jobs


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(jobs, "WORKSPACE", tmp_path)
    # 前のテストのジョブが実行中のまま残っていると、次の確認を始められない
    monkeypatch.setattr(jobs, "_jobs", {})
    return TestClient(app_module.app)


@pytest.fixture
def wav(tmp_path):
    path = tmp_path / "tone.wav"
    subprocess.run(
        ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=duration=1.5", str(path)],
        check=True,
    )
    return path


def test_分割できない音源の確認は失敗として理由を返す(client, wav):
    # ffmpeg に渡せない音源（中身が WAV でない）だと、ボーカル分離の前の変換で失敗する
    broken = wav.with_name("broken.wav")
    broken.write_bytes(b"not audio")
    res = client.post(
        "/jobs", json={"audio_path": str(broken), "sha256": "0" * 64, "lyrics": {"phrases": []}, "taps": {}}
    )
    job_id = res.json()["jobId"]
    for _ in range(100):
        job = client.get(f"/jobs/{job_id}").json()
        if job["status"] != "running":
            break
        time.sleep(0.05)
    assert job["status"] == "failed"
    assert job["error"].startswith("ffmpeg が失敗しました")


def test_確認の実行中は別の確認を始められない(client, wav, monkeypatch):
    monkeypatch.setattr(jobs, "run", lambda *args: time.sleep(0.3))
    body = {"audio_path": str(wav), "sha256": "0" * 64, "lyrics": {"phrases": []}, "taps": {}}
    assert client.post("/jobs", json=body).status_code == 200
    assert client.post("/jobs", json=body).status_code == 409


def test_実行中のジョブの_id_を返し_なければ_null(client, wav, monkeypatch):
    assert client.get("/jobs/running").json() == {"jobId": None}
    monkeypatch.setattr(jobs, "run", lambda *args: time.sleep(0.3))
    body = {"audio_path": str(wav), "sha256": "0" * 64, "lyrics": {"phrases": []}, "taps": {}}
    job_id = client.post("/jobs", json=body).json()["jobId"]
    assert client.get("/jobs/running").json() == {"jobId": job_id}


def test_終わったジョブは次のジョブを始めると消える(client, wav, monkeypatch):
    def finish(job, *args):
        job.status = "done"

    monkeypatch.setattr(jobs, "run", finish)
    body = {"audio_path": str(wav), "sha256": "0" * 64, "lyrics": {"phrases": []}, "taps": {}}
    first = client.post("/jobs", json=body).json()["jobId"]
    for _ in range(100):
        if client.get(f"/jobs/{first}").json()["status"] == "done":
            break
        time.sleep(0.01)
    second = client.post("/jobs", json=body).json()["jobId"]
    assert client.get(f"/jobs/{first}").status_code == 404
    assert client.get(f"/jobs/{second}").status_code == 200


def test_終わらない外部コマンドは止めて失敗にする(tmp_path, monkeypatch):
    monkeypatch.setattr(jobs, "PROCESS_TIMEOUT_SEC", 0.1)
    job = jobs.Job(id="x")
    with pytest.raises(RuntimeError, match="終わりませんでした"):
        jobs._run_process(job, "sleep", ["sleep", "5"], tmp_path / "log.txt")
    assert job.proc.poll() is not None


def test_存在しないジョブは404(client):
    assert client.get("/jobs/none").status_code == 404
    assert client.post("/jobs/none/cancel").status_code == 404
