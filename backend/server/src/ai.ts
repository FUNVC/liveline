// AI 環境（backend/ai の FastAPI）への中継。
// ai が起動していなくても他の機能は動くよう、接続できないときは 503 を返す

import path from "node:path";
import { Hono } from "hono";
import { HttpError } from "./errors.ts";
import type { Storage } from "./storage.ts";

async function forward(aiUrl: string, pathname: string, init?: RequestInit): Promise<Response> {
  let upstream: Response;
  try {
    upstream = await fetch(`${aiUrl}${pathname}`, init);
  } catch {
    throw new HttpError(503, "AI 環境が起動していません");
  }
  return new Response(upstream.body, {
    status: upstream.status,
    headers: { "Content-Type": upstream.headers.get("content-type") ?? "application/json" },
  });
}

const post = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export function aiRoutes(storage: Storage, aiUrl: string) {
  const app = new Hono();

  app.post("/api/lyrics/split", async (c) => forward(aiUrl, "/lyrics/split", post(await c.req.json().catch(() => null))));
  app.post("/api/lyrics/readings", async (c) => forward(aiUrl, "/lyrics/readings", post(await c.req.json().catch(() => null))));

  app.post("/api/lives/:liveId/songs/:songId/check", async (c) => {
    const { liveId, songId } = c.req.param();
    const project = await storage.readProject(liveId, songId);
    if (!project.audio || !project.lyrics) throw new HttpError(409, "音源と歌詞を取り込んでから実行してください");
    const body = await c.req.json().catch(() => null);
    return forward(
      aiUrl,
      "/jobs",
      post({
        audio_path: path.join(storage.songDir(liveId, songId), project.audio.path),
        sha256: project.audio.sha256,
        lyrics: project.lyrics,
        taps: body?.taps,
      }),
    );
  });

  // 拍の検出。数秒で終わるので、ジョブにせず結果をそのまま返す
  app.post("/api/lives/:liveId/songs/:songId/beats", async (c) => {
    const { liveId, songId } = c.req.param();
    const project = await storage.readProject(liveId, songId);
    if (!project.audio) throw new HttpError(409, "音源を取り込んでから実行してください");
    const body = await c.req.json().catch(() => null);
    const bpm = body?.bpm ?? null;
    if (bpm !== null && !(typeof bpm === "number" && bpm >= 30 && bpm <= 300)) throw new HttpError(422, "bpm は 30〜300 の数値にしてください");
    return forward(aiUrl, "/beats", post({ audio_path: path.join(storage.songDir(liveId, songId), project.audio.path), bpm }));
  });

  app.get("/api/jobs/:id", (c) => forward(aiUrl, `/jobs/${encodeURIComponent(c.req.param("id"))}`));
  app.post("/api/jobs/:id/cancel", (c) =>
    forward(aiUrl, `/jobs/${encodeURIComponent(c.req.param("id"))}/cancel`, { method: "POST" }),
  );

  return app;
}
