// 映像の書き出し。
//
// 画面側がフレームを描いてエンコードし、セグメント（短い MP4）ごとに送ってくる。
// 全部そろったら FFmpeg で連結し、映像はそのまま（-c:v copy）、音声はローカル音源を AAC にして 1 本の MP4 にする。
// 途中で失敗しても、送信済みのセグメントは残るので、同じ内容でもう一度始めれば続きから再開できる。

import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readdir, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { Hono, type Context } from "hono";
import { HttpError } from "./errors.ts";
import { serveFile } from "./files.ts";
import { probeDurationMs, type Storage } from "./storage.ts";

const execFileAsync = promisify(execFile);

// 1 つの動画のセグメント数の上限（10 秒 × 1000 = 約 2.7 時間）。不正な番号で任意のファイル名を作らせないため
const MAX_SEGMENTS = 1000;

const segmentName = (index: number) => `segment_${String(index).padStart(5, "0")}.mp4`;

async function exists(file: string): Promise<boolean> {
  return stat(file).then(
    () => true,
    () => false,
  );
}

export function exportsRoutes(storage: Storage) {
  const app = new Hono();

  async function exportDir(c: Context): Promise<string> {
    const { liveId, songId, signature } = c.req.param() as Record<string, string>;
    await storage.readProject(liveId, songId);
    return storage.exportDir(liveId, songId, signature);
  }

  app.get("/api/lives/:liveId/songs/:songId/exports/:signature", async (c) => {
    const dir = await exportDir(c);
    const names = await readdir(dir).catch(() => [] as string[]);
    const segments = names
      .map((name) => /^segment_(\d+)\.mp4$/.exec(name))
      .filter((m) => m !== null)
      .map((m) => Number(m[1]))
      .sort((a, b) => a - b);
    return c.json({ segments, done: names.includes("video.mp4") });
  });

  app.put("/api/lives/:liveId/songs/:songId/exports/:signature/segments/:index", async (c) => {
    const { liveId } = c.req.param();
    const dir = await exportDir(c);
    const index = Number(c.req.param("index"));
    if (!Number.isInteger(index) || index < 0 || index >= MAX_SEGMENTS) {
      throw new HttpError(400, "セグメント番号が範囲外です");
    }
    const data = Buffer.from(await c.req.arrayBuffer());
    // FFmpeg は中身を見て形式を判断し、形式によっては別のファイルや URL を読みに行く。
    // MP4（先頭近くに ftyp ボックスがある）以外は受け付けない
    if (data.subarray(4, 8).toString("latin1") !== "ftyp") throw new HttpError(400, "MP4 ではありません");
    await storage.liveWrite(liveId, async () => {
      await mkdir(dir, { recursive: true });
      // 受信の途中で止まっても、途中までのファイルをセグメントとして扱わないよう、一時ファイル経由で置く
      // 同じ番号の送信が重なっても混ざらないよう、毎回名前を変える
      const tmp = path.join(dir, `segment_${String(index).padStart(5, "0")}.${randomUUID()}.tmp`);
      await writeFile(tmp, data);
      await rename(tmp, path.join(dir, segmentName(index)));
    });
    return c.json({});
  });

  app.post("/api/lives/:liveId/songs/:songId/exports/:signature/finish", async (c) => {
    const { liveId, songId, signature } = c.req.param();
    const dir = await exportDir(c);
    const project = await storage.readProject(liveId, songId);
    if (!project.audio) throw new HttpError(409, "音源がありません");
    const body = await c.req.json().catch(() => null);
    const { count, durationMs } = body ?? {};
    if (!Number.isInteger(count) || typeof durationMs !== "number" || !(durationMs > 0) || !Number.isFinite(durationMs)) {
      throw new HttpError(400, "count と durationMs が必要です");
    }
    if (count <= 0 || count > MAX_SEGMENTS) throw new HttpError(400, "セグメント数が範囲外です");

    const video = path.join(dir, "video.mp4");
    const { audio } = project;
    // 同じ書き出しの finish が重なると（リロードしてやり直す、2 つ目のタブで書き出すなど）、2 つの FFmpeg の出力が混ざる。
    // 順番に行い、先に済んでいれば連結し直さない
    const result = await storage.guarded(liveId, `export:${songId}:${signature}`, async () => {
      if (await exists(video)) return { durationMs: await probeDurationMs(video) };
      const segments = Array.from({ length: count }, (_, i) => path.join(dir, segmentName(i)));
      const missing: number[] = [];
      for (const [i, p] of segments.entries()) if (!(await exists(p))) missing.push(i);
      if (missing.length > 0) throw new HttpError(409, `セグメントが足りません: ${missing.slice(0, 5)}`);

      const work = randomUUID();
      const listing = path.join(dir, `segments.${work}.txt`);
      const tmp = path.join(dir, `video.${work}.tmp`);
      await writeFile(listing, segments.map((p) => `file '${path.resolve(p)}'\n`).join(""), "utf-8");
      try {
        await execFileAsync("ffmpeg", [
          "-y", "-v", "error",
          // 連結する各ファイルの中身から別のファイルや URL を読まないよう、プロトコルを file に限る
          "-protocol_whitelist", "file",
          "-f", "concat", "-safe", "0", "-i", listing,
          "-i", path.join(storage.songDir(liveId, songId), audio.path),
          "-map", "0:v:0", "-map", "1:a:0",
          "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
          // 動画の尺は音源の長さに合わせる
          "-t", (durationMs / 1000).toFixed(3),
          "-movflags", "+faststart", "-f", "mp4", tmp,
        ]);
      } catch (e) {
        await Promise.all([tmp, listing].map((p) => rm(p, { force: true })));
        const stderr = String((e as { stderr?: string }).stderr ?? e);
        throw new HttpError(500, `FFmpeg が失敗しました: ${stderr.slice(-500)}`);
      }
      await rename(tmp, video);
      await Promise.all([...segments, listing].map((p) => unlink(p).catch(() => {})));
      return { durationMs: await probeDurationMs(video) };
    });
    return c.json(result);
  });

  app.get("/api/lives/:liveId/songs/:songId/exports/:signature/video", async (c) => {
    const { liveId, songId } = c.req.param();
    const dir = await exportDir(c);
    const file = path.join(dir, "video.mp4");
    if (!(await exists(file))) throw new HttpError(404);
    const { name } = await storage.readProject(liveId, songId);
    return serveFile(c.req.raw, file, { downloadName: `${name}.mp4` });
  });

  app.delete("/api/lives/:liveId/songs/:songId/exports/:signature", async (c) => {
    const dir = await exportDir(c);
    await storage.liveWrite(c.req.param("liveId"), () => rm(dir, { recursive: true, force: true }));
    return c.json({});
  });

  return app;
}
