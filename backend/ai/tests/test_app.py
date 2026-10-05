import subprocess
import time

import pytest
from fastapi.testclient import TestClient

from textalive_backend import app as app_module
from textalive_backend import jobs


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(jobs, "WORKSPACE", tmp_path)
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
    assert "失敗しました" in job["error"]


def test_確認の実行中は別の確認を始められない(client, wav, monkeypatch):
    monkeypatch.setattr(jobs, "run", lambda *args: time.sleep(0.3))
    body = {"audio_path": str(wav), "sha256": "0" * 64, "lyrics": {"phrases": []}, "taps": {}}
    assert client.post("/jobs", json=body).status_code == 200
    assert client.post("/jobs", json=body).status_code == 409


def test_存在しないジョブは404(client):
    assert client.get("/jobs/none").status_code == 404
    assert client.post("/jobs/none/cancel").status_code == 404


def test_拍の検出は音源のパスを受け取り_読み込めなければ422(client, wav, tmp_path):
    ok = client.post("/beats", json={"audio_path": str(wav)})
    assert ok.status_code == 200
    # 1.5 秒の音は短すぎて拍を検出しない
    assert ok.json() == {"beats": [], "bpm": None}

    broken = tmp_path / "broken.wav"
    broken.write_bytes(b"not audio")
    assert client.post("/beats", json={"audio_path": str(broken)}).status_code == 422
