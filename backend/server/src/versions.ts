// 素材のバージョン。リリック映像は書き出し結果から、モーション映像はアップロードから登録する。
// バージョンは追記だけで、既存のものを上書き・削除しない。

import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { copyFile, mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { MOTION_SIZES, type AssetVersion, type LightingVersion, type LyricVersion, type MotionVersion } from "@liveline/shared";
import { Hono, type Context } from "hono";
import { HttpError } from "./errors.ts";
import { serveFile } from "./files.ts";
import { parseLightingData } from "./lighting.ts";
import { SHA256 } from "./records.ts";
import { probeVideo, type VideoInfo } from "./media.ts";
import type { Storage } from "./storage.ts";

// ブラウザ（Chromium）で再生できるコンテナ
const VIDEO_EXTENSIONS = [".mp4", ".mov", ".m4v", ".webm"];

type VideoBase = { id: string; name: string; createdAt: string; file: string } & VideoInfo;

export function versionsRoutes(storage: Storage) {
  const app = new Hono();

  app.get("/api/lives/:liveId/songs/:songId/versions", async (c) => {
    const { liveId, songId } = c.req.param();
    await storage.readProject(liveId, songId);
    return c.json(await storage.readVersions(liveId, songId));
  });

  // 書き出し済みの動画を、新しいリリック映像のバージョンとして登録する。
  // 同じ書き出し（signature が同じ）はすでに登録済みなら、新しく作らずそのバージョンを返す
  app.post("/api/lives/:liveId/songs/:songId/versions/lyric", async (c) => {
    const { liveId, songId } = c.req.param();
    const project = await storage.readProject(liveId, songId);
    if (!project.audio) throw new HttpError(409, "音源がありません");
    const body = await c.req.json().catch(() => null);
    const { signature, sceneHash } = body ?? {};
    if (!SHA256.test(signature) || !SHA256.test(sceneHash)) throw new HttpError(400, "signature と sceneHash が必要です");
    const source = path.join(storage.exportDir(liveId, songId, signature), "video.mp4");
    if (!(await stat(source).catch(() => null))?.isFile()) throw new HttpError(409, "書き出し済みの動画がありません");

    const { audio } = project;
    const result = await storage.addVersion(liveId, songId, async (existing) => {
      const found = existing.find((v) => v.kind === "lyric" && v.source === "export" && v.signature === signature);
      if (found) return { version: found, created: false };
      const info = await probeVideo(source);
      if (!info) throw new HttpError(500, "書き出した動画を読み込めません");
      const id = randomUUID();
      const dir = storage.versionDir(liveId, songId, id);
      await mkdir(dir, { recursive: true });
      await copyFile(source, path.join(dir, "video.mp4"));
      const version: LyricVersion = {
        id,
        kind: "lyric",
        source: "export",
        name: `${info.width}×${info.height} ${info.fps}fps`,
        createdAt: new Date().toISOString(),
        file: `assets/versions/${id}/video.mp4`,
        ...info,
        audioSha256: audio.sha256,
        sceneHash,
        signature,
      };
      return { version, created: true };
    });
    return c.json(result);
  });

  // 本体をそのまま受け取って保存する（数 GB になりうるので、メモリに載せない）。
  // 受け取った動画の検査（info は読み込めた動画の寸法など）は check で行う
  const receiveVideo = async (
    c: Context,
    check: ((info: VideoInfo) => void) | null,
    make: (base: VideoBase) => AssetVersion,
  ) => {
    const { liveId, songId } = c.req.param() as Record<string, string>;
    await storage.readProject(liveId, songId);
    const originalName = c.req.query("name") ?? "";
    const ext = path.extname(originalName).toLowerCase();
    if (!VIDEO_EXTENSIONS.includes(ext)) {
      throw new HttpError(422, `対応する形式は ${VIDEO_EXTENSIONS.join(" ")} です`);
    }
    if (!c.req.raw.body) throw new HttpError(422, "動画が必要です");

    const tmpRoot = await mkdtemp(path.join(tmpdir(), "liveline-"));
    try {
      const tmp = path.join(tmpRoot, `upload${ext}`);
      await pipeline(Readable.fromWeb(c.req.raw.body as never), createWriteStream(tmp));
      const info = await probeVideo(tmp);
      if (!info) throw new HttpError(422, "動画として読み込めません");
      check?.(info);
      const id = randomUUID();
      const { version } = await storage.addVersion(liveId, songId, async () => {
        const dir = storage.versionDir(liveId, songId, id);
        await mkdir(dir, { recursive: true });
        // 一時ディレクトリは別のファイルシステムのことがあるので、移動ではなくコピーする
        await copyFile(tmp, path.join(dir, `video${ext}`));
        const base = { id, name: originalName, createdAt: new Date().toISOString(), file: `assets/versions/${id}/video${ext}`, ...info };
        return { version: make(base), created: true };
      });
      return c.json(version);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  };

  // 外で作ったリリックビデオを取り込む。大きさは問わない（ライブの画面に合わない大きさは、画面で警告する）
  app.post("/api/lives/:liveId/songs/:songId/versions/lyric/import", (c) =>
    receiveVideo(
      c,
      null,
      (base): LyricVersion => ({ ...base, kind: "lyric", source: "import" }),
    ),
  );

  // lit=1 は、Blender でムービングLEDを焼き込んだ映像
  app.post("/api/lives/:liveId/songs/:songId/versions/motion", (c) =>
    receiveVideo(
      c,
      (info) => {
        if (!MOTION_SIZES.some(([w, h]) => w === info.width && h === info.height)) {
          const allowed = MOTION_SIZES.map(([w, h]) => `${w}×${h}`).join("、");
          throw new HttpError(422, `解像度は ${allowed} のいずれかにしてください（この動画は ${info.width}×${info.height}）`);
        }
      },
      (base): MotionVersion => ({ ...base, kind: "motion", lit: c.req.query("lit") === "1" }),
    ),
  );

  // 照明の演出データを、新しいバージョンとして登録する。保存のたびに別のバージョンになる
  app.post("/api/lives/:liveId/songs/:songId/versions/lighting", async (c) => {
    const { liveId, songId } = c.req.param();
    await storage.readProject(liveId, songId);
    const body = await c.req.json().catch(() => null);
    const data = parseLightingData(body?.data);
    const name = typeof body?.name === "string" && body.name.trim() !== "" ? body.name.trim() : "演出";
    const id = randomUUID();
    const { version } = await storage.addVersion(liveId, songId, async () => {
      const dir = storage.versionDir(liveId, songId, id);
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, "lighting.json"), JSON.stringify(data), "utf-8");
      const version: LightingVersion = {
        id,
        kind: "lighting",
        name,
        createdAt: new Date().toISOString(),
        file: `assets/versions/${id}/lighting.json`,
        audioSha256: data.audioSha256,
      };
      return { version, created: true };
    });
    return c.json(version);
  });

  // 映像と演出データは別の API で配信する（種類が違うバージョンは見つからない扱い）
  const serveVersion = async (c: Context, kind: "video" | "lighting") => {
    const { liveId, songId } = c.req.param() as Record<string, string>;
    const version = (await storage.readVersions(liveId, songId)).find((v) => v.id === c.req.param("versionId"));
    if (!version || (version.kind === "lighting") !== (kind === "lighting")) throw new HttpError(404);
    return serveFile(c.req.raw, path.join(storage.songDir(liveId, songId), version.file));
  };
  app.get("/api/lives/:liveId/songs/:songId/versions/:versionId/video", (c) => serveVersion(c, "video"));
  app.get("/api/lives/:liveId/songs/:songId/versions/:versionId/lighting", (c) => serveVersion(c, "lighting"));

  return app;
}
