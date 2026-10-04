import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createApp } from "./app.ts";

const SIGNATURE = "a".repeat(64);
const dir = mkdtempSync(path.join(tmpdir(), "textalive-test-"));

function ffmpeg(...args: string[]) {
  execFileSync("ffmpeg", ["-v", "error", "-y", ...args]);
}

const wavPath = path.join(dir, "tone.wav");
beforeAll(() => ffmpeg("-f", "lavfi", "-i", "sine=duration=1.5", wavPath));

function setup(aiUrl = "http://127.0.0.1:1") {
  const workspace = mkdtempSync(path.join(dir, "ws-"));
  const app = createApp({ workspace, aiUrl, frontendDist: path.join(dir, "no-dist") });
  const json = (method: string, url: string, body: unknown) =>
    app.request(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const createProject = async (name = "t") => (await (await json("POST", "/api/projects", { name })).json()) as any;
  const upload = (id: string) => {
    const form = new FormData();
    form.append("file", new File([readFileSync(wavPath)], "元の曲.wav"));
    return app.request(`/api/projects/${id}/audio`, { method: "POST", body: form });
  };
  return { app, workspace, json, createProject, upload };
}

describe("プロジェクト", () => {
  test("音源登録で長さとハッシュが保存されコピーされ、Range で部分取得できる", async () => {
    const { app, createProject, upload } = setup();
    const project = await createProject();
    const { audio } = (await (await upload(project.id)).json()) as any;
    expect(audio.originalName).toBe("元の曲.wav");
    expect(Math.abs(audio.durationMs - 1500)).toBeLessThan(30);
    expect(audio.path).toBe("assets/audio.wav");

    const whole = Buffer.from(await (await app.request(`/api/projects/${project.id}/audio`)).arrayBuffer());
    expect(whole.equals(readFileSync(wavPath))).toBe(true);

    const part = await app.request(`/api/projects/${project.id}/audio`, { headers: { Range: "bytes=10-19" } });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe(`bytes 10-19/${whole.length}`);
    expect(Buffer.from(await part.arrayBuffer()).equals(whole.subarray(10, 20))).toBe(true);

    const bad = await app.request(`/api/projects/${project.id}/audio`, { headers: { Range: `bytes=${whole.length}-` } });
    expect(bad.status).toBe(416);
  });

  test("保存でクライアントから音源情報を書き換えられない", async () => {
    const { json, createProject, upload } = setup();
    const project = await createProject();
    await upload(project.id);
    const saved = (await (await json("PUT", `/api/projects/${project.id}`, { ...project, name: "新名", audio: null })).json()) as any;
    expect(saved.name).toBe("新名");
    expect(saved.audio.originalName).toBe("元の曲.wav");
  });

  test("UUID 形式でない id はワークスペース外を指せない", async () => {
    const { app } = setup();
    expect((await app.request("/api/projects/..%2F..%2Fetc")).status).toBe(404);
    expect((await app.request("/api/projects/not-a-uuid")).status).toBe(404);
  });

  test("トークンは環境変数から返し、未設定なら 404", async () => {
    const { app } = setup();
    const saved = process.env.TEXTALIVE_TOKEN;
    try {
      delete process.env.TEXTALIVE_TOKEN;
      expect((await app.request("/api/textalive-token")).status).toBe(404);
      process.env.TEXTALIVE_TOKEN = "abc";
      expect(await (await app.request("/api/textalive-token")).json()).toEqual({ token: "abc" });
    } finally {
      if (saved === undefined) delete process.env.TEXTALIVE_TOKEN;
      else process.env.TEXTALIVE_TOKEN = saved;
    }
  });

  test("v1 のプロジェクトは groundTruth が taps に移り、歌詞の出どころが付く", async () => {
    const { app, workspace, createProject } = setup();
    const project = await createProject();
    const old = { ...project, schemaVersion: 1, lyrics: { phrases: [] }, groundTruth: { "0-0": 1200 } };
    writeFileSync(path.join(workspace, "projects", project.id, "project.json"), JSON.stringify(old));

    const loaded = (await (await app.request(`/api/projects/${project.id}`)).json()) as any;

    expect(loaded.taps).toEqual({ "0-0": 1200 });
    expect(loaded.groundTruth).toBeUndefined();
    expect(loaded.lyricsSource).toBe("textalive");
    expect(loaded.schemaVersion).toBe(4);
  });

  test("v3 までの AI 補正の結果は捨てられる", async () => {
    const { app, workspace, createProject } = setup();
    const project = await createProject();
    const old = {
      ...project,
      schemaVersion: 3,
      timings: { confirmed: [[0, 1]], candidate: [[2, 3]] },
      ai: { candidate: [[2, 3]], confidence: {} },
    };
    writeFileSync(path.join(workspace, "projects", project.id, "project.json"), JSON.stringify(old));

    const loaded = (await (await app.request(`/api/projects/${project.id}`)).json()) as any;

    expect(loaded.ai).toBeUndefined();
    expect(loaded.timings).toEqual({ confirmed: [[0, 1]] });
    expect(loaded.schemaVersion).toBe(4);
  });
});

describe("書き出し", () => {
  const makeSegment = (file: string, color: string) =>
    ffmpeg("-f", "lavfi", "-i", `color=c=${color}:s=320x180:r=30:d=1`, "-c:v", "libx264", "-pix_fmt", "yuv420p", file);

  test("セグメントを連結して音源つきの動画にし、途中のセグメントは続きから使える", async () => {
    const { app, json, createProject, upload } = setup();
    const project = await createProject("曲");
    await upload(project.id);
    const base = `/api/projects/${project.id}/exports/${SIGNATURE}`;
    const put = (i: number, file: string) =>
      app.request(`${base}/segments/${i}`, { method: "PUT", body: readFileSync(file) });

    const segments = ["red", "blue"].map((color, i) => {
      const file = path.join(dir, `s${i}-${project.id}.mp4`);
      makeSegment(file, color);
      return file;
    });
    await put(0, segments[0]);
    // 1 つ送ったところで中断 → 状態を見ると続きがわかる
    expect(await (await app.request(base)).json()).toEqual({ segments: [0], done: false });
    // 足りないまま連結しようとすると止まる
    expect((await json("POST", `${base}/finish`, { count: 2, durationMs: 1500 })).status).toBe(409);

    await put(1, segments[1]);
    const res = (await (await json("POST", `${base}/finish`, { count: 2, durationMs: 1500 })).json()) as any;
    // 尺は音源（1.5 秒）に合わせ、映像（2 秒分）を切る
    expect(Math.abs(res.durationMs - 1500)).toBeLessThan(100);

    const out = path.join(dir, `out-${project.id}.mp4`);
    writeFileSync(out, Buffer.from(await (await app.request(`${base}/video`)).arrayBuffer()));
    const streams = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name", "-of", "csv=p=0", out])
      .toString()
      .split(/\s+/)
      .filter(Boolean)
      .sort();
    expect(streams).toEqual(["aac", "h264"]);
    expect((await (await app.request(base)).json() as any).segments).toEqual([]);
  });

  test("MP4 でないセグメントと範囲外の番号は受け付けない", async () => {
    const { app, createProject } = setup();
    const project = await createProject("曲");
    const base = `/api/projects/${project.id}/exports/${SIGNATURE}`;
    const put = (i: number, body: Uint8Array) => app.request(`${base}/segments/${i}`, { method: "PUT", body });

    const playlist = new TextEncoder().encode("#EXTM3U\n#EXTINF:1,\nfile:///etc/hosts\n");
    expect((await put(0, playlist)).status).toBe(400);
    expect((await put(99999, Buffer.from("\x00\x00\x00\x18ftypmp42", "latin1"))).status).toBe(400);
    expect(((await (await app.request(base)).json()) as any).segments).toEqual([]);
  });

  test("signature の形式が不正なら 404", async () => {
    const { app, createProject } = setup();
    const project = await createProject("曲");
    expect((await app.request(`/api/projects/${project.id}/exports/notahash`)).status).toBe(404);
  });
});

describe("AI 環境への中継", () => {
  test("ai が起動していなければ 503", async () => {
    const { json } = setup();
    expect((await json("POST", "/api/lyrics/split", { text: "あ" })).status).toBe(503);
  });

  test("歌声の確認は、音源と歌詞がなければ ai に送らず 409", async () => {
    const { json, createProject, upload } = setup();
    const project = await createProject();
    await upload(project.id);
    expect((await json("POST", `/api/projects/${project.id}/check`, { taps: {} })).status).toBe(409);
  });

  describe("ai が起動しているとき", () => {
    let stub: Server;
    let received: unknown;
    let aiUrl: string;
    beforeAll(async () => {
      stub = createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => {
          received = chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString()) : null;
          res.writeHead(req.url === "/jobs" ? 200 : 409, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ jobId: "j1" }));
        });
      });
      await new Promise<void>((resolve) => stub.listen(0, "127.0.0.1", resolve));
      aiUrl = `http://127.0.0.1:${(stub.address() as { port: number }).port}`;
    });
    afterAll(() => stub.close());

    test("確認の開始で、音源のパス・ハッシュ・歌詞・タップを ai に渡し、ai の状態コードをそのまま返す", async () => {
      const { workspace, json, createProject, upload } = setup(aiUrl);
      const project = await createProject();
      const { audio } = (await (await upload(project.id)).json()) as any;
      const lyrics = { phrases: [] };
      await json("PUT", `/api/projects/${project.id}`, { ...project, lyrics });

      const res = await json("POST", `/api/projects/${project.id}/check`, { taps: { "0-0": 100 } });

      expect(await res.json()).toEqual({ jobId: "j1" });
      expect(received).toEqual({
        audio_path: path.join(workspace, "projects", project.id, "assets", "audio.wav"),
        sha256: audio.sha256,
        lyrics,
        taps: { "0-0": 100 },
      });
      expect((await json("POST", "/api/jobs/x/cancel", {})).status).toBe(409);
    });
  });
});
