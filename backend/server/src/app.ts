import { createWriteStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Hono } from "hono";
import { aiRoutes } from "./ai.ts";
import { beatsRoutes } from "./beats.ts";
import { HttpError } from "./errors.ts";
import { exportsRoutes } from "./exports.ts";
import { serveFile } from "./files.ts";
import { livesRoutes } from "./lives.ts";
import { packagesRoutes } from "./packages.ts";
import { createStorage } from "./storage.ts";
import { versionsRoutes } from "./versions.ts";

export type AppOptions = {
  workspace: string;
  aiUrl: string;
  // 配信するフロントエンドのビルド結果。なければ配信しない
  frontendDist: string;
};

export function createApp({ workspace, aiUrl, frontendDist }: AppOptions) {
  const storage = createStorage(workspace);
  const app = new Hono();

  app.onError((e, c) => {
    if (e instanceof HttpError) return c.json({ detail: e.message }, e.status as 400);
    console.error(e);
    return c.json({ detail: "Internal Server Error" }, 500);
  });

  app.get("/api/textalive-token", (c) => {
    // TextAlive App API はブラウザで動くので、フロントエンドにだけ渡す。プロジェクトやログには残さない
    const token = process.env.TEXTALIVE_TOKEN;
    if (!token) throw new HttpError(404, "TEXTALIVE_TOKEN が .env に設定されていません");
    return c.json({ token });
  });

  const SONGS = "/api/lives/:liveId/songs";
  const SONG = `${SONGS}/:songId`;

  app.get(SONGS, async (c) => c.json(await storage.listProjects(c.req.param("liveId"))));

  app.post(SONGS, async (c) => {
    const body = await c.req.json().catch(() => null);
    if (typeof body?.name !== "string") throw new HttpError(422, "name が必要です");
    return c.json(await storage.createProject(c.req.param("liveId"), body.name));
  });

  app.get(SONG, async (c) => c.json(await storage.readProject(c.req.param("liveId"), c.req.param("songId"))));

  app.put(SONG, async (c) => {
    const { liveId, songId } = c.req.param();
    const data = await c.req.json().catch(() => null);
    if (typeof data !== "object" || data === null || Array.isArray(data)) throw new HttpError(422, "object が必要です");
    // 一覧と書き出しのファイル名に使うので、name が文字列でないものは保存しない
    if (typeof data.name !== "string") throw new HttpError(422, "name が必要です");
    // 音源情報はサーバーが管理する値なので、クライアントから上書きさせない
    return c.json(await storage.updateProject(liveId, songId, (current) => ({ ...data, audio: current.audio, id: songId })));
  });

  app.post(`${SONG}/audio`, async (c) => {
    const { liveId, songId } = c.req.param();
    await storage.readProject(liveId, songId);
    const file = (await c.req.formData()).get("file");
    if (typeof file === "string" || file === null) throw new HttpError(422, "file が必要です");
    const dir = await mkdtemp(path.join(tmpdir(), "textalive-"));
    try {
      const tmp = path.join(dir, "upload");
      await pipeline(Readable.fromWeb(file.stream() as never), createWriteStream(tmp));
      return c.json(await storage.registerAudio(liveId, songId, tmp, file.name || "audio"));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  app.get(`${SONG}/audio`, async (c) => {
    const { liveId, songId } = c.req.param();
    const { audio } = await storage.readProject(liveId, songId);
    if (!audio) throw new HttpError(404);
    // Range リクエストに対応するので、<audio> でシークできる
    return serveFile(c.req.raw, path.join(storage.songDir(liveId, songId), audio.path));
  });

  app.route("/", exportsRoutes(storage));
  app.route("/", versionsRoutes(storage));
  app.route("/", livesRoutes(storage));
  app.route("/", packagesRoutes(storage));
  app.route("/", beatsRoutes(storage));
  app.route("/", aiRoutes(storage, aiUrl));

  // API ルートより後に登録して、/api を静的ファイルが覆わないようにする
  app.get("*", async (c) => {
    const root = path.resolve(frontendDist);
    let file: string;
    try {
      file = path.resolve(root, `.${decodeURIComponent(c.req.path)}`);
    } catch {
      // %ZZ のような壊れたエスケープ
      throw new HttpError(404);
    }
    // dist の外を指すパスは通さない
    if (file !== root && !file.startsWith(root + path.sep)) throw new HttpError(404);
    const info = await stat(file).catch(() => null);
    if (info?.isDirectory()) file = path.join(file, "index.html");
    if (!(await stat(file).catch(() => null))?.isFile()) {
      // 画面の URL（/lives/<id>/setlist など）は、リロードしても開けるよう index.html を返す。ファイルや API の取り違えは 404 のまま
      if (path.extname(c.req.path) !== "" || c.req.path.startsWith("/api/")) throw new HttpError(404);
      file = path.join(root, "index.html");
      if (!(await stat(file).catch(() => null))?.isFile()) throw new HttpError(404);
    }
    return serveFile(c.req.raw, file);
  });

  return app;
}
