import os
import tempfile
from pathlib import Path

from fastapi import FastAPI, HTTPException, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import storage

FRONTEND_DIST = Path(__file__).resolve().parents[3] / "frontend" / "dist"

app = FastAPI()


class CreateProject(BaseModel):
    name: str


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


# API ルートより後に登録して、/api を静的ファイルが覆わないようにする
if FRONTEND_DIST.exists():
    app.mount("/", StaticFiles(directory=FRONTEND_DIST, html=True))
