from pathlib import Path

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from . import jobs, lyrics_text

app = FastAPI()


class LyricsText(BaseModel):
    text: str


class Words(BaseModel):
    words: list[str]


class StartJob(BaseModel):
    audio_path: Path
    sha256: str
    lyrics: dict
    # 確認する見本タップ。キーは単語の開始が "フレーズ番号-単語番号"
    taps: dict[str, float]


@app.post("/lyrics/split")
def split_lyrics(body: LyricsText):
    return {"phrases": lyrics_text.split_phrases(body.text)}


@app.post("/lyrics/readings")
def readings(body: Words):
    # 強制アラインメントに使う読み。単語ごとの上書きがないときの値を、画面に見せるために返す
    return {"readings": [lyrics_text.reading(w) for w in body.words]}


@app.post("/jobs")
def start_job(body: StartJob):
    try:
        job = jobs.start(body.audio_path, body.sha256, body.lyrics, body.taps)
    except RuntimeError as e:
        raise HTTPException(409, str(e)) from None
    return {"jobId": job.id}


# /jobs/{job_id} より先に定義して、"running" をジョブ id として扱わせない
@app.get("/jobs/running")
def get_running_job():
    job = jobs.running()
    return {"jobId": job.id if job else None}


@app.get("/jobs/{job_id}")
def get_job(job_id: str):
    job = jobs.get(job_id)
    if job is None:
        raise HTTPException(404)
    return {"status": job.status, "stage": job.stage, "error": job.error, "result": job.result}


@app.post("/jobs/{job_id}/cancel")
def cancel_job(job_id: str):
    job = jobs.get(job_id)
    if job is None:
        raise HTTPException(404)
    jobs.cancel(job)
    return {}
