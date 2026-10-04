"""プロジェクトの保存先とファイル操作。

プロジェクトは workspace/projects/<id>/ 以下に置く。
  project.json  自動保存の最新版
  assets/       コピーした音源
workspace/cache/<音源の sha256>/  AI 補正の中間結果
"""

import hashlib
import json
import os
import shutil
import subprocess
import uuid
from pathlib import Path

SCHEMA_VERSION = 3

WORKSPACE = Path(os.environ.get("TEXTALIVE_WORKSPACE", Path.cwd() / "workspace"))


def projects_dir() -> Path:
    return WORKSPACE / "projects"


def cache_dir(audio_sha256: str) -> Path:
    # 音源のハッシュごとの中間結果（分離したボーカル、文字起こし）。プロジェクトを消しても再利用できる
    return WORKSPACE / "cache" / audio_sha256


def project_dir(project_id: str) -> Path:
    # パス区切りを含む id でワークスペース外を触らせないため、uuid の形式だけ通す
    try:
        uuid.UUID(project_id)
    except ValueError:
        raise KeyError(project_id) from None
    return projects_dir() / project_id


def _migrate(data: dict) -> dict:
    # v1 の groundTruth（評価用の手打ち）は、v2 では AI 補正の入力と共通の taps になる。
    # v1 の歌詞はすべて TextAlive からの取り込み
    if data.get("schemaVersion", 1) < 2:
        if "groundTruth" in data:
            data["taps"] = data.pop("groundTruth")
        if "lyrics" in data:
            data["lyricsSource"] = "textalive"
        data["schemaVersion"] = 2
    # v2 の timings.candidate（AI の結果）は、v3 では確定値と別に ai.candidate として持つ。最新の結果だけを持つ
    if data["schemaVersion"] < 3:
        candidate = (data.get("timings") or {}).pop("candidate", None)
        if candidate is not None and data.get("ai"):
            data["ai"]["candidate"] = candidate
        data["schemaVersion"] = 3
    return data


def read_project(project_id: str) -> dict:
    path = project_dir(project_id) / "project.json"
    if not path.exists():
        raise KeyError(project_id)
    return _migrate(json.loads(path.read_text(encoding="utf-8")))


def write_project(project_id: str, data: dict) -> None:
    # 書き込み途中の失敗でプロジェクトファイルが壊れないよう、一時ファイル経由で置き換える
    directory = project_dir(project_id)
    directory.mkdir(parents=True, exist_ok=True)
    tmp = directory / "project.json.tmp"
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(directory / "project.json")


def create_project(name: str) -> dict:
    project_id = str(uuid.uuid4())
    data = {
        "schemaVersion": SCHEMA_VERSION,
        "id": project_id,
        "name": name,
        "audio": None,
        "alignment": {"offsetMs": 0, "scale": 1},
    }
    write_project(project_id, data)
    return data


def list_projects() -> list[dict]:
    if not projects_dir().exists():
        return []
    projects = []
    for path in projects_dir().glob("*/project.json"):
        data = _migrate(json.loads(path.read_text(encoding="utf-8")))
        projects.append({"id": data["id"], "name": data["name"]})
    return sorted(projects, key=lambda p: p["name"])


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def probe_duration_ms(path: Path) -> int:
    result = subprocess.run(
        [
            "ffprobe",
            "-v", "error",
            "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1",
            str(path),
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    return round(float(result.stdout.strip()) * 1000)


def register_audio(project_id: str, source: Path, original_name: str) -> dict:
    """音源を assets/ にコピーし、相対パス・元ファイル名・長さ・ハッシュを project.json に記録する。"""
    project = read_project(project_id)
    assets = project_dir(project_id) / "assets"
    # 差し替え時に古い音源が残らないようにする
    shutil.rmtree(assets, ignore_errors=True)
    assets.mkdir(parents=True)

    # 元のファイル名は表示用にだけ保存し、コピー先は固定の名前にする（不正な名前の影響を避けるため）
    dest = assets / f"audio{Path(original_name).suffix.lower()}"
    shutil.copyfile(source, dest)

    project["audio"] = {
        "path": f"assets/{dest.name}",
        "originalName": original_name,
        "durationMs": probe_duration_ms(dest),
        "sha256": sha256_of(dest),
    }
    write_project(project_id, project)
    return project


def export_dir(project_id: str, signature: str) -> Path:
    # 書き出しの作業場所。signature は画面側が描画内容から作る SHA-256 で、同じ内容なら同じ場所を使って続きから再開する
    if len(signature) != 64 or any(c not in "0123456789abcdef" for c in signature):
        raise KeyError(signature)
    return project_dir(project_id) / "exports" / signature
