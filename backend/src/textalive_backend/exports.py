"""映像の書き出し。

画面側がフレームを描いてエンコードし、セグメント（短い MP4）ごとに送ってくる。
全部そろったら FFmpeg で連結し、映像はそのまま（-c:v copy）、音声はローカル音源を AAC にして 1 本の MP4 にする。
途中で失敗しても、送信済みのセグメントは残るので、同じ内容でもう一度始めれば続きから再開できる。
"""

import subprocess
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel

from . import storage

router = APIRouter(prefix="/api/projects/{project_id}/exports/{signature}")


def _dir(project_id: str, signature: str) -> Path:
    try:
        storage.read_project(project_id)
        return storage.export_dir(project_id, signature)
    except KeyError:
        raise HTTPException(404) from None


def _segment(directory: Path, index: int) -> Path:
    return directory / f"segment_{index:05d}.mp4"


class Finish(BaseModel):
    count: int
    durationMs: int


@router.get("")
def status(project_id: str, signature: str):
    directory = _dir(project_id, signature)
    segments = sorted(int(p.stem.split("_")[1]) for p in directory.glob("segment_*.mp4"))
    return {"segments": segments, "done": (directory / "video.mp4").exists()}


@router.put("/segments/{index}")
async def put_segment(project_id: str, signature: str, index: int, request: Request):
    directory = _dir(project_id, signature)
    directory.mkdir(parents=True, exist_ok=True)
    data = await request.body()
    if not data:
        raise HTTPException(400, "セグメントが空です")
    # 受信の途中で止まっても、途中までのファイルをセグメントとして扱わないよう、一時ファイル経由で置く
    tmp = directory / f"segment_{index:05d}.tmp"
    tmp.write_bytes(data)
    tmp.replace(_segment(directory, index))
    return {}


@router.post("/finish")
def finish(project_id: str, signature: str, body: Finish):
    directory = _dir(project_id, signature)
    project = storage.read_project(project_id)
    if not project.get("audio"):
        raise HTTPException(409, "音源がありません")
    segments = [_segment(directory, i) for i in range(body.count)]
    missing = [i for i, p in enumerate(segments) if not p.exists()]
    if missing:
        raise HTTPException(409, f"セグメントが足りません: {missing[:5]}")

    listing = directory / "segments.txt"
    listing.write_text("".join(f"file '{p.resolve()}'\n" for p in segments), encoding="utf-8")
    tmp = directory / "video.mp4.tmp"
    result = subprocess.run(
        [
            "ffmpeg", "-y", "-v", "error",
            "-f", "concat", "-safe", "0", "-i", str(listing),
            "-i", str(storage.project_dir(project_id) / project["audio"]["path"]),
            "-map", "0:v:0", "-map", "1:a:0",
            "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
            # 動画の尺は音源の長さに合わせる
            "-t", f"{body.durationMs / 1000:.3f}",
            "-movflags", "+faststart", "-f", "mp4", str(tmp),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode != 0:
        raise HTTPException(500, f"FFmpeg が失敗しました: {result.stderr[-500:]}")
    tmp.replace(directory / "video.mp4")
    for p in [*segments, listing]:
        p.unlink(missing_ok=True)
    return {"durationMs": storage.probe_duration_ms(directory / "video.mp4")}


@router.get("/video")
def video(project_id: str, signature: str):
    directory = _dir(project_id, signature)
    path = directory / "video.mp4"
    if not path.exists():
        raise HTTPException(404)
    name = storage.read_project(project_id)["name"]
    return FileResponse(path, media_type="video/mp4", filename=f"{name}.mp4")


@router.delete("")
def discard(project_id: str, signature: str):
    directory = _dir(project_id, signature)
    if directory.exists():
        for p in directory.glob("*"):
            p.unlink()
        directory.rmdir()
    return {}
