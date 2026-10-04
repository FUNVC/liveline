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


def test_歌詞を取り込む前の確認は失敗として理由を返す(client, wav):
    project = client.post("/api/projects", json={"name": "t"}).json()
    client.post(f"/api/projects/{project['id']}/audio", files={"file": ("a.wav", wav.read_bytes())})
    job_id = client.post(f"/api/projects/{project['id']}/check", json={"taps": {}}).json()["jobId"]
    for _ in range(50):
        job = client.get(f"/api/jobs/{job_id}").json()
        if job["status"] != "running":
            break
        time.sleep(0.05)
    assert job["status"] == "failed"
    assert "歌詞" in job["error"]


def make_segment(path, color):
    subprocess.run(
        [
            "ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", f"color=c={color}:s=320x180:r=30:d=1",
            "-c:v", "libx264", "-pix_fmt", "yuv420p", str(path),
        ],
        check=True,
    )


SIGNATURE = "a" * 64


def test_セグメントを連結して音源つきの動画にし_途中のセグメントは続きから使える(client, wav, tmp_path):
    project = client.post("/api/projects", json={"name": "曲"}).json()
    base = f"/api/projects/{project['id']}"
    client.post(f"{base}/audio", files={"file": ("a.wav", wav.read_bytes())})
    for i, color in enumerate(["red", "blue"]):
        seg = tmp_path / f"s{i}.mp4"
        make_segment(seg, color)
        if i == 0:
            client.put(f"{base}/exports/{SIGNATURE}/segments/0", content=seg.read_bytes())
    # 1 つ送ったところで中断 → 状態を見ると続きがわかる
    assert client.get(f"{base}/exports/{SIGNATURE}").json() == {"segments": [0], "done": False}
    # 足りないまま連結しようとすると止まる
    assert client.post(f"{base}/exports/{SIGNATURE}/finish", json={"count": 2, "durationMs": 1500}).status_code == 409

    client.put(f"{base}/exports/{SIGNATURE}/segments/1", content=(tmp_path / "s1.mp4").read_bytes())
    res = client.post(f"{base}/exports/{SIGNATURE}/finish", json={"count": 2, "durationMs": 1500})
    # 尺は音源（1.5 秒）に合わせ、映像（2 秒分）を切る
    assert abs(res.json()["durationMs"] - 1500) < 100
    out = tmp_path / "out.mp4"
    out.write_bytes(client.get(f"{base}/exports/{SIGNATURE}/video").content)
    streams = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "stream=codec_name", "-of", "csv=p=0", str(out)],
        capture_output=True, text=True, check=True,
    ).stdout.split()
    assert sorted(streams) == ["aac", "h264"]
    assert client.get(f"{base}/exports/{SIGNATURE}").json()["segments"] == []


def test_MP4でないセグメントと範囲外の番号は受け付けない(client):
    project = client.post("/api/projects", json={"name": "曲"}).json()
    base = f"/api/projects/{project['id']}/exports/{SIGNATURE}"
    playlist = b"#EXTM3U\n#EXTINF:1,\nfile:///etc/hosts\n"
    assert client.put(f"{base}/segments/0", content=playlist).status_code == 400
    assert client.put(f"{base}/segments/99999", content=b"\x00\x00\x00\x18ftypmp42").status_code == 400
    assert client.get(base).json()["segments"] == []


def test_signatureの形式が不正なら404(client):
    project = client.post("/api/projects", json={"name": "曲"}).json()
    assert client.get(f"/api/projects/{project['id']}/exports/../x").status_code == 404
    assert client.get(f"/api/projects/{project['id']}/exports/notahash").status_code == 404


def test_v1のプロジェクトはgroundTruthがtapsに移り歌詞の出どころが付く(client):
    project = client.post("/api/projects", json={"name": "t"}).json()
    old = {**project, "schemaVersion": 1, "lyrics": {"phrases": []}, "groundTruth": {"0-0": 1200}}
    storage.write_project(project["id"], old)

    loaded = client.get(f"/api/projects/{project['id']}").json()

    assert loaded["taps"] == {"0-0": 1200}
    assert "groundTruth" not in loaded
    assert loaded["lyricsSource"] == "textalive"
    assert loaded["schemaVersion"] == 4


def test_v3までのAI補正の結果は捨てられる(client):
    project = client.post("/api/projects", json={"name": "t"}).json()
    old = {
        **project,
        "schemaVersion": 3,
        "timings": {"confirmed": [[0, 1]], "candidate": [[2, 3]]},
        "ai": {"candidate": [[2, 3]], "confidence": {}},
    }
    storage.write_project(project["id"], old)

    loaded = client.get(f"/api/projects/{project['id']}").json()

    assert "ai" not in loaded
    assert loaded["timings"] == {"confirmed": [[0, 1]]}
    assert loaded["schemaVersion"] == 4
