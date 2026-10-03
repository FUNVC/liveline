import subprocess
import time

import pytest
from fastapi.testclient import TestClient

from textalive_backend import app as app_module
from textalive_backend import storage


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(storage, "WORKSPACE", tmp_path)
    return TestClient(app_module.app)


@pytest.fixture
def wav(tmp_path):
    path = tmp_path / "tone.wav"
    subprocess.run(
        ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=duration=1.5", str(path)],
        check=True,
    )
    return path


def test_音源登録で長さとハッシュが保存されコピーされる(client, wav):
    project = client.post("/api/projects", json={"name": "t"}).json()
    res = client.post(
        f"/api/projects/{project['id']}/audio",
        files={"file": ("元の曲.wav", wav.read_bytes())},
    )
    audio = res.json()["audio"]
    assert audio["originalName"] == "元の曲.wav"
    assert audio["durationMs"] == pytest.approx(1500, abs=30)
    assert audio["path"] == "assets/audio.wav"
    assert client.get(f"/api/projects/{project['id']}/audio").content == wav.read_bytes()


def test_保存でクライアントから音源情報を書き換えられない(client, wav):
    project = client.post("/api/projects", json={"name": "t"}).json()
    client.post(
        f"/api/projects/{project['id']}/audio",
        files={"file": ("a.wav", wav.read_bytes())},
    )
    saved = client.put(
        f"/api/projects/{project['id']}", json={**project, "name": "新名", "audio": None}
    ).json()
    assert saved["name"] == "新名"
    assert saved["audio"]["originalName"] == "a.wav"


def test_UUID形式でないidはワークスペース外を指せない(client):
    assert client.get("/api/projects/..%2F..%2Fetc").status_code == 404
    assert client.get("/api/projects/not-a-uuid").status_code == 404


def test_トークンは環境変数から返し未設定なら404(client, monkeypatch):
    monkeypatch.delenv("TEXTALIVE_TOKEN", raising=False)
    assert client.get("/api/textalive-token").status_code == 404
    monkeypatch.setenv("TEXTALIVE_TOKEN", "abc")
    assert client.get("/api/textalive-token").json() == {"token": "abc"}


def test_歌詞を取り込む前のAI補正は失敗として理由を返す(client, wav):
    project = client.post("/api/projects", json={"name": "t"}).json()
    client.post(f"/api/projects/{project['id']}/audio", files={"file": ("a.wav", wav.read_bytes())})
    job_id = client.post(f"/api/projects/{project['id']}/align", json={}).json()["jobId"]
    for _ in range(50):
        job = client.get(f"/api/jobs/{job_id}").json()
        if job["status"] != "running":
            break
        time.sleep(0.05)
    assert job["status"] == "failed"
    assert "歌詞" in job["error"]
