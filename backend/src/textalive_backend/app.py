import os
import tempfile
from pathlib import Path

from fastapi import FastAPI, HTTPException, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import exports, jobs, lyrics_text, storage
from .align import kana

FRONTEND_DIST = Path(__file__).resolve().parents[3] / "frontend" / "dist"

app = FastAPI()
app.include_router(exports.router)


class CreateProject(BaseModel):
    name: str


class AlignRequest(BaseModel):
    # Whisper の単語開始が実際より早く出る分（ms）。Phase 0 の 2 曲で 350〜520ms で、2 曲の正解で調整した値
    biasMs: int = 340


class LyricsText(BaseModel):
    text: str


class Words(BaseModel):
    words: list[str]


@app.post("/api/lyrics/split")
def split_lyrics(body: LyricsText):
    return {"phrases": lyrics_text.split_phrases(body.text)}


@app.post("/api/lyrics/readings")
def readings(body: Words):
    # Whisper との対応づけに使う読み。単語ごとの上書きがないときの値を、画面に見せるために返す
    return {"readings": [kana(w) for w in body.words]}


@app.get("/api/textalive-token")
def textalive_token():
    # TextAlive App API はブラウザで動くので、フロントエンドにだけ渡す。プロジェクトやログには残さない
    token = os.environ.get("TEXTALIVE_TOKEN")
    if not token:
        raise HTTPException(404, "TEXTALIVE_TOKEN が .env に設定されていません")
    return {"token": token}


@app.get("/api/projects")
def list_projects():
    return storage.list_projects()


@app.post("/api/projects")
def create_project(body: CreateProject):
    return storage.create_project(body.name)


@app.get("/api/projects/{project_id}")
def get_project(project_id: str):
    try:
        return storage.read_project(project_id)
    except KeyError:
        raise HTTPException(404) from None


@app.put("/api/projects/{project_id}")
def save_project(project_id: str, data: dict):
    try:
        storage.read_project(project_id)
    except KeyError:
        raise HTTPException(404) from None
    # 音源情報はサーバーが管理する値なので、クライアントから上書きさせない
    data["audio"] = storage.read_project(project_id)["audio"]
    data["id"] = project_id
    storage.write_project(project_id, data)
    return data


@app.post("/api/projects/{project_id}/audio")
async def upload_audio(project_id: str, file: UploadFile):
    try:
        storage.read_project(project_id)
    except KeyError:
        raise HTTPException(404) from None
    with tempfile.NamedTemporaryFile(delete=False) as tmp:
        while chunk := await file.read(1 << 20):
            tmp.write(chunk)
    try:
        return storage.register_audio(project_id, Path(tmp.name), file.filename or "audio")
    finally:
        Path(tmp.name).unlink(missing_ok=True)


@app.get("/api/projects/{project_id}/audio")
def get_audio(project_id: str):
    try:
        audio = storage.read_project(project_id)["audio"]
    except KeyError:
        raise HTTPException(404) from None
    if audio is None:
        raise HTTPException(404)
    # FileResponse が Range リクエストに対応するので、<audio> でシークできる
    return FileResponse(storage.project_dir(project_id) / audio["path"])


@app.post("/api/projects/{project_id}/align")
def start_align(project_id: str, body: AlignRequest):
    try:
        storage.read_project(project_id)
    except KeyError:
        raise HTTPException(404) from None
    try:
        job = jobs.start(project_id, body.biasMs)
    except RuntimeError as e:
        raise HTTPException(409, str(e)) from None
    return {"jobId": job.id}


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str):
    job = jobs.get(job_id)
    if job is None:
        raise HTTPException(404)
    return {"status": job.status, "stage": job.stage, "error": job.error, "result": job.result}


@app.post("/api/jobs/{job_id}/cancel")
def cancel_job(job_id: str):
    job = jobs.get(job_id)
    if job is None:
        raise HTTPException(404)
    jobs.cancel(job)
    return {}


# API ルートより後に登録して、/api を静的ファイルが覆わないようにする
if FRONTEND_DIST.exists():
    app.mount("/", StaticFiles(directory=FRONTEND_DIST, html=True))
