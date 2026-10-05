import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { DEFAULT_LIVE_SETTINGS } from "@textalive/shared";
import { createApp } from "./app.ts";

const SIGNATURE = "a".repeat(64);
// 曲はライブの中に作る。テストの workspace には、このライブを 1 つ置いておく
const LIVE = "00000000-0000-4000-8000-000000000001";
const SONGS = `/api/lives/${LIVE}/songs`;
const dir = mkdtempSync(path.join(tmpdir(), "textalive-test-"));

function ffmpeg(...args: string[]) {
  execFileSync("ffmpeg", ["-v", "error", "-y", ...args]);
}

const wavPath = path.join(dir, "tone.wav");
beforeAll(() => ffmpeg("-f", "lavfi", "-i", "sine=duration=1.5", wavPath));

function setup(aiUrl = "http://127.0.0.1:1") {
  const workspace = mkdtempSync(path.join(dir, "ws-"));
  mkdirSync(path.join(workspace, "lives", LIVE), { recursive: true });
  writeFileSync(path.join(workspace, "lives", LIVE, "live.json"), JSON.stringify({ id: LIVE, name: "ライブ", setlist: [], settings: DEFAULT_LIVE_SETTINGS }));
  const app = createApp({ workspace, aiUrl, frontendDist: path.join(dir, "no-dist") });
  const json = (method: string, url: string, body: unknown) =>
    app.request(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const createProject = async (name = "t") => (await (await json("POST", SONGS, { name })).json()) as any;
  const upload = (id: string) => {
    const form = new FormData();
    form.append("file", new File([readFileSync(wavPath)], "元の曲.wav"));
    return app.request(`${SONGS}/${id}/audio`, { method: "POST", body: form });
  };
  const live = async () => (await (await app.request(`/api/lives/${LIVE}`)).json()) as any;
  return { app, workspace, json, createProject, upload, live };
}

describe("プロジェクト", () => {
  test("音源登録で長さとハッシュが保存されコピーされ、Range で部分取得できる", async () => {
    const { app, createProject, upload } = setup();
    const project = await createProject();
    const { audio } = (await (await upload(project.id)).json()) as any;
    expect(audio.originalName).toBe("元の曲.wav");
    expect(Math.abs(audio.durationMs - 1500)).toBeLessThan(30);
    expect(audio.path).toBe("assets/audio.wav");

    const whole = Buffer.from(await (await app.request(`${SONGS}/${project.id}/audio`)).arrayBuffer());
    expect(whole.equals(readFileSync(wavPath))).toBe(true);

    const part = await app.request(`${SONGS}/${project.id}/audio`, { headers: { Range: "bytes=10-19" } });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe(`bytes 10-19/${whole.length}`);
    expect(Buffer.from(await part.arrayBuffer()).equals(whole.subarray(10, 20))).toBe(true);

    const bad = await app.request(`${SONGS}/${project.id}/audio`, { headers: { Range: `bytes=${whole.length}-` } });
    expect(bad.status).toBe(416);
  });

  test("保存でクライアントから音源情報を書き換えられない", async () => {
    const { json, createProject, upload } = setup();
    const project = await createProject();
    await upload(project.id);
    const saved = (await (await json("PUT", `${SONGS}/${project.id}`, { ...project, name: "新名", audio: null })).json()) as any;
    expect(saved.name).toBe("新名");
    expect(saved.audio.originalName).toBe("元の曲.wav");
  });

  test("UUID 形式でない id はワークスペース外を指せない", async () => {
    const { app } = setup();
    expect((await app.request(`${SONGS}/..%2F..%2Fetc`)).status).toBe(404);
    expect((await app.request(`${SONGS}/not-a-uuid`)).status).toBe(404);
    expect((await app.request("/api/lives/not-a-uuid/songs")).status).toBe(404);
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
    writeFileSync(path.join(workspace, "lives", LIVE, "songs", project.id, "project.json"), JSON.stringify(old));

    const loaded = (await (await app.request(`${SONGS}/${project.id}`)).json()) as any;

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
    writeFileSync(path.join(workspace, "lives", LIVE, "songs", project.id, "project.json"), JSON.stringify(old));

    const loaded = (await (await app.request(`${SONGS}/${project.id}`)).json()) as any;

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
    const base = `${SONGS}/${project.id}/exports/${SIGNATURE}`;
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
    const base = `${SONGS}/${project.id}/exports/${SIGNATURE}`;
    const put = (i: number, body: Uint8Array) => app.request(`${base}/segments/${i}`, { method: "PUT", body });

    const playlist = new TextEncoder().encode("#EXTM3U\n#EXTINF:1,\nfile:///etc/hosts\n");
    expect((await put(0, playlist)).status).toBe(400);
    expect((await put(99999, Buffer.from("\x00\x00\x00\x18ftypmp42", "latin1"))).status).toBe(400);
    expect(((await (await app.request(base)).json()) as any).segments).toEqual([]);
  });

  test("signature の形式が不正なら 404", async () => {
    const { app, createProject } = setup();
    const project = await createProject("曲");
    expect((await app.request(`${SONGS}/${project.id}/exports/notahash`)).status).toBe(404);
  });
});

describe("素材バージョンとライブ", () => {
  const SCENE_HASH = "b".repeat(64);
  const makeVideo = (file: string, size: string) =>
    ffmpeg("-f", "lavfi", "-i", `color=c=red:s=${size}:r=30:d=1`, "-c:v", "libx264", "-pix_fmt", "yuv420p", file);
  const motionPath = path.join(dir, "motion.mp4");
  beforeAll(() => makeVideo(motionPath, "1920x1080"));

  // 書き出しを 1 つ完成させる（セグメント 1 つ）
  async function exportOne(ctx: ReturnType<typeof setup>, songId: string, signature: string) {
    const segment = path.join(dir, `seg-${songId}.mp4`);
    makeVideo(segment, "320x180");
    const base = `${SONGS}/${songId}/exports/${signature}`;
    await ctx.app.request(`${base}/segments/0`, { method: "PUT", body: readFileSync(segment) });
    await ctx.json("POST", `${base}/finish`, { count: 1, durationMs: 1500 });
  }

  const registerLyric = (ctx: ReturnType<typeof setup>, songId: string, signature: string) =>
    ctx.json("POST", `${SONGS}/${songId}/versions/lyric`, { signature, sceneHash: SCENE_HASH });

  const uploadMotion = (ctx: ReturnType<typeof setup>, songId: string, file: string, name = "motion.mp4") =>
    ctx.app.request(`${SONGS}/${songId}/versions/motion?name=${encodeURIComponent(name)}`, {
      method: "POST",
      body: readFileSync(file),
    });

  const lightingData = (extra = {}) => ({
    schemaVersion: 1,
    audioSha256: "c".repeat(64),
    bpm: 120,
    beats: [0.5, 1, 1.5],
    beatsPerBar: 4,
    firstBarBeat: 0,
    steps: [null, { name: "chase", speed: 0.25, color: [255, 0, 0], brightness: 1 }, null],
    ...extra,
  });
  const registerLighting = (ctx: ReturnType<typeof setup>, songId: string, data: unknown = lightingData()) =>
    ctx.json("POST", `${SONGS}/${songId}/versions/lighting`, { name: "サビ強め", data });

  test("書き出しをリリック映像のバージョンに登録し、同じ書き出しは二重に登録しない", async () => {
    const ctx = setup();
    const song = await ctx.createProject("曲");
    await ctx.upload(song.id);
    await exportOne(ctx, song.id, SIGNATURE);

    const first = (await (await registerLyric(ctx, song.id, SIGNATURE)).json()) as any;
    expect(first.created).toBe(true);
    expect(first.version).toMatchObject({ kind: "lyric", signature: SIGNATURE, sceneHash: SCENE_HASH, width: 320, height: 180, fps: 30 });
    expect(first.version.audioSha256).toBeTruthy();

    const again = (await (await registerLyric(ctx, song.id, SIGNATURE)).json()) as any;
    expect(again).toEqual({ version: first.version, created: false });
    expect(await (await ctx.app.request(`${SONGS}/${song.id}/versions`)).json()).toEqual([first.version]);

    // 書き出しの作業場所を消しても、登録したバージョンの動画は残る
    await ctx.app.request(`${SONGS}/${song.id}/exports/${SIGNATURE}`, { method: "DELETE" });
    const video = await ctx.app.request(`${SONGS}/${song.id}/versions/${first.version.id}/video`);
    expect(video.status).toBe(200);
  });

  test("音源を差し替えても、登録済みのバージョンの動画は残る", async () => {
    const ctx = setup();
    const song = await ctx.createProject("曲");
    await ctx.upload(song.id);
    const version = (await (await uploadMotion(ctx, song.id, motionPath)).json()) as any;
    expect(version.file).toMatch(/^assets\/versions\//);

    await ctx.upload(song.id);

    expect((await ctx.app.request(`${SONGS}/${song.id}/versions/${version.id}/video`)).status).toBe(200);
  });

  test("書き出しが済んでいない signature は登録できない", async () => {
    const ctx = setup();
    const song = await ctx.createProject("曲");
    await ctx.upload(song.id);
    expect((await registerLyric(ctx, song.id, SIGNATURE)).status).toBe(409);
    expect((await ctx.json("POST", `${SONGS}/${song.id}/versions/lyric`, { signature: "x", sceneHash: SCENE_HASH })).status).toBe(400);
  });

  test("モーション映像は対応する解像度だけ登録でき、同じ動画でも登録のたびに別のバージョンになる", async () => {
    const ctx = setup();
    const song = await ctx.createProject("曲");

    const ok = await uploadMotion(ctx, song.id, motionPath);
    expect(ok.status).toBe(200);
    const version = (await ok.json()) as any;
    expect(version).toMatchObject({ kind: "motion", name: "motion.mp4", width: 1920, height: 1080, fps: 30 });
    expect(Math.abs(version.durationMs - 1000)).toBeLessThan(100);

    const small = path.join(dir, "small.mp4");
    makeVideo(small, "1280x720");
    const tooSmall = await uploadMotion(ctx, song.id, small);
    expect(tooSmall.status).toBe(422);
    expect(await tooSmall.json()).toEqual({ detail: expect.stringContaining("1280×720") });

    expect((await uploadMotion(ctx, song.id, wavPath)).status).toBe(422);
    expect((await uploadMotion(ctx, song.id, motionPath, "motion.txt")).status).toBe(422);

    const second = (await (await uploadMotion(ctx, song.id, motionPath)).json()) as any;
    expect(second.id).not.toBe(version.id);
    const ids = ((await (await ctx.app.request(`${SONGS}/${song.id}/versions`)).json()) as any[]).map((v) => v.id);
    expect(ids).toEqual([version.id, second.id]);
  });

  test("照明の演出データは検査して登録され、登録のたびに別のバージョンになる。映像の API からは配信しない", async () => {
    const ctx = setup();
    const song = await ctx.createProject("曲");

    const res = await registerLighting(ctx, song.id);
    expect(res.status).toBe(200);
    const version = (await res.json()) as any;
    expect(version).toMatchObject({ kind: "lighting", name: "サビ強め", audioSha256: "c".repeat(64) });
    const served = await ctx.app.request(`${SONGS}/${song.id}/versions/${version.id}/lighting`);
    expect(await served.json()).toEqual(lightingData());
    expect((await ctx.app.request(`${SONGS}/${song.id}/versions/${version.id}/video`)).status).toBe(404);

    const second = (await (await registerLighting(ctx, song.id)).json()) as any;
    expect(second.id).not.toBe(version.id);

    const step = { name: "chase", speed: 1, color: [0, 0, 0], brightness: 1 };
    for (const bad of [
      lightingData({ schemaVersion: 2 }),
      lightingData({ audioSha256: "x" }),
      lightingData({ bpm: 20 }),
      lightingData({ bpm: "120" }),
      lightingData({ beats: [1, 1, 2] }),
      lightingData({ steps: [null] }),
      lightingData({ firstBarBeat: 3 }),
      lightingData({ beatsPerBar: 0 }),
      lightingData({ steps: [null, { ...step, name: "strobe" }, null] }),
      lightingData({ steps: [null, { ...step, color: [256, 0, 0] }, null] }),
      lightingData({ steps: [null, { ...step, brightness: 1.5 }, null] }),
    ]) {
      expect((await registerLighting(ctx, song.id, bad)).status).toBe(422);
    }
    const ids = ((await (await ctx.app.request(`${SONGS}/${song.id}/versions`)).json()) as any[]).map((v) => v.id);
    expect(ids).toEqual([version.id, second.id]);
  });

  test("ライブの使用バージョンは明示して選び、新しいバージョンを登録しても変わらない", async () => {
    const ctx = setup();
    const song = await ctx.createProject("曲");
    await ctx.upload(song.id);
    const live = await ctx.live();
    const motion = (await (await uploadMotion(ctx, song.id, motionPath)).json()) as any;

    const item = { id: "item-1", songId: song.id, lyricVersionId: null, motionVersionId: motion.id, lightingVersionId: null };
    const saved = await ctx.json("PUT", `/api/lives/${live.id}`, { name: "ライブ", setlist: [item], settings: live.settings });
    expect(saved.status).toBe(200);

    await uploadMotion(ctx, song.id, motionPath);
    await exportOne(ctx, song.id, SIGNATURE);
    await registerLyric(ctx, song.id, SIGNATURE);

    expect(((await (await ctx.app.request(`/api/lives/${live.id}`)).json()) as any).setlist).toEqual([item]);
    expect(await (await ctx.app.request("/api/lives")).json()).toEqual([{ id: live.id, name: "ライブ" }]);
  });

  test("同じ曲を複数回配置できるが、存在しない曲・バージョン、種類違いのバージョンは保存できない", async () => {
    const ctx = setup();
    const song = await ctx.createProject("曲");
    const live = await ctx.live();
    const motion = (await (await uploadMotion(ctx, song.id, motionPath)).json()) as any;
    const put = (setlist: unknown[]) => ctx.json("PUT", `/api/lives/${live.id}`, { name: "ライブ", setlist, settings: live.settings });
    const item = (id: string, extra = {}) => ({ id, songId: song.id, lyricVersionId: null, motionVersionId: null, lightingVersionId: null, ...extra });
    const lighting = (await (await registerLighting(ctx, song.id)).json()) as any;
    const missing = "00000000-0000-4000-8000-000000000000";

    expect((await put([item("a"), item("b")])).status).toBe(200);
    expect((await put([item("a"), item("a")])).status).toBe(422);
    expect((await put([item("a", { songId: missing })])).status).toBe(422);
    expect((await put([item("a", { motionVersionId: missing })])).status).toBe(422);
    // モーション映像のバージョンはリリック映像には選べない。照明も種類が合うものだけ
    expect((await put([item("a", { lyricVersionId: motion.id })])).status).toBe(422);
    expect((await put([item("a", { lightingVersionId: motion.id })])).status).toBe(422);
    expect((await put([item("a", { motionVersionId: lighting.id })])).status).toBe(422);
    expect((await put([item("a", { lightingVersionId: lighting.id })])).status).toBe(200);
    // 「最新」は、どの種類にも選べる
    expect((await put([item("a", { lyricVersionId: "latest", motionVersionId: "latest", lightingVersionId: "latest" })])).status).toBe(200);
    expect(((await (await ctx.app.request(`/api/lives/${live.id}`)).json()) as any).setlist).toHaveLength(1);
  });

  test("ほかのライブの曲はセットリストに入れられない", async () => {
    const ctx = setup();
    const other = (await (await ctx.json("POST", "/api/lives", { name: "別のライブ" })).json()) as any;
    const song = (await (await ctx.json("POST", `/api/lives/${other.id}/songs`, { name: "別の曲" })).json()) as any;
    const live = await ctx.live();
    const item = { id: "a", songId: song.id, lyricVersionId: null, motionVersionId: null, lightingVersionId: null };
    expect((await ctx.json("PUT", `/api/lives/${live.id}`, { name: "ライブ", setlist: [item], settings: live.settings })).status).toBe(422);
    expect((await ctx.json("PUT", `/api/lives/${other.id}`, { name: "別のライブ", setlist: [item], settings: other.settings })).status).toBe(200);
  });

  test("出力の設定は専用の API で、器具のアドレスの範囲を検査して保存する", async () => {
    const ctx = setup();
    const live = await ctx.live();
    const { outputs } = live.settings;
    const put = (fixture: unknown) => ctx.json("PUT", `/api/lives/${live.id}/outputs`, { ...outputs, fixtures: { ...outputs.fixtures, a: fixture } });
    expect((await put({ address: 509, delayMs: 30 })).status).toBe(200);
    expect((await ctx.live()).settings.outputs.fixtures.a).toEqual({ address: 509, delayMs: 30 });
    // セットリストの保存は、出力の設定を古い値に戻さない
    await ctx.json("PUT", `/api/lives/${live.id}`, { name: "ライブ", setlist: [], settings: live.settings });
    expect((await ctx.live()).settings.outputs.fixtures.a).toEqual({ address: 509, delayMs: 30 });
    expect((await put({ address: 510, delayMs: 0 })).status).toBe(422);
    expect((await put({ address: 0, delayMs: 0 })).status).toBe(422);
    expect((await put({ address: null, delayMs: -1 })).status).toBe(422);
  });

  test("切り替え設定は範囲を検査して保存し、画像のファイル名はクライアントから変えられない", async () => {
    const ctx = setup();
    const live = await ctx.live();
    expect(live.settings.transition).toEqual({ mode: "fadeOutIn", fadeOutSec: 1, fadeInSec: 1 });
    const put = (settings: unknown) => ctx.json("PUT", `/api/lives/${live.id}`, { name: "ライブ", setlist: [], settings });

    const changed = { ...live.settings, transition: { mode: "crossfade", fadeOutSec: 1, fadeInSec: 2.5 }, endFadeSec: 3 };
    expect((await put(changed)).status).toBe(200);
    expect((await put({ ...changed, transition: { ...changed.transition, mode: "wipe" } })).status).toBe(422);
    expect((await put({ ...changed, endFadeSec: -1 })).status).toBe(422);
    expect((await put({ ...changed, endFadeSec: 11 })).status).toBe(422);

    const forged = await put({ ...changed, images: { ...live.settings.images, endLyric: "../../x" } });
    expect(((await forged.json()) as any).settings.images.endLyric).toBeNull();
  });

  test("開始前・終了後の画像はスロットごとに 1 枚で、置き換えると古いファイルが消える", async () => {
    const ctx = setup();
    const live = await ctx.live();
    const put = (slot: string, name: string, body: Uint8Array | string = "img") =>
      ctx.app.request(`/api/lives/${live.id}/images/${slot}?name=${name}`, { method: "PUT", body });

    const first = (await (await put("endLyric", "a.png", "first")).json()) as any;
    expect(first.settings.images.endLyric).toMatch(/^endLyric-.+\.png$/);
    const res = await ctx.app.request(`/api/lives/${live.id}/images/endLyric`);
    expect(await res.text()).toBe("first");
    expect(res.headers.get("content-type")).toBe("image/png");

    const second = (await (await put("endLyric", "b.jpg", "second")).json()) as any;
    const dir = path.join(ctx.workspace, "lives", live.id, "images");
    expect(readdirSync(dir)).toEqual([second.settings.images.endLyric]);
    expect(second.settings.images.endLyric).toMatch(/\.jpg$/);
    // 保存したライブの設定が画像の登録を消さない
    const saved = (await (await ctx.json("PUT", `/api/lives/${live.id}`, { name: "ライブ", setlist: [], settings: first.settings })).json()) as any;
    expect(saved.settings.images.endLyric).toBe(second.settings.images.endLyric);

    expect((await put("endLyric", "c.gif")).status).toBe(422);
    expect((await put("nowhere", "c.png")).status).toBe(404);
    expect((await put("endMotion", "c.png", "")).status).toBe(422);

    const removed = (await (await ctx.app.request(`/api/lives/${live.id}/images/endLyric`, { method: "DELETE" })).json()) as any;
    expect(removed.settings.images.endLyric).toBeNull();
    expect(readdirSync(dir)).toEqual([]);
    expect((await ctx.app.request(`/api/lives/${live.id}/images/endLyric`)).status).toBe(404);
  });

  describe("ライブのエクスポート", () => {
    const putLive = (ctx: ReturnType<typeof setup>, live: any, setlist: unknown[]) =>
      ctx.json("PUT", `/api/lives/${live.id}`, { name: "ライブ", setlist, settings: live.settings });
    const packageTo = (ctx: ReturnType<typeof setup>, live: any, to: string) => ctx.json("POST", `/api/lives/${live.id}/package`, { dir: to });
    const newDir = () => path.join(mkdtempSync(path.join(dir, "pkg-")), "out");

    test("選んだ素材だけが入り、書き出し先を workspace にすれば元の workspace なしで再生できる", async () => {
      const ctx = setup();
      const song = await ctx.createProject("曲");
      await ctx.upload(song.id);
      // 制作データは再生に要らないので、エクスポートには入らない
      await ctx.json("PUT", `${SONGS}/${song.id}`, { ...song, lyrics: { phrases: [] } });
      await exportOne(ctx, song.id, SIGNATURE);
      const lyric = ((await (await registerLyric(ctx, song.id, SIGNATURE)).json()) as any).version;
      const motion = (await (await uploadMotion(ctx, song.id, motionPath)).json()) as any;
      const unused = (await (await uploadMotion(ctx, song.id, motionPath)).json()) as any;
      const lighting = (await (await registerLighting(ctx, song.id)).json()) as any;
      const unusedLighting = (await (await registerLighting(ctx, song.id)).json()) as any;
      let live = await ctx.live();
      live = await (await ctx.app.request(`/api/lives/${live.id}/images/endLyric?name=end.png`, { method: "PUT", body: "img" })).json();
      const item = (id: string) => ({ id, songId: song.id, lyricVersionId: lyric.id, motionVersionId: motion.id, lightingVersionId: lighting.id });
      await putLive(ctx, live, [item("a"), item("b")]);

      const out = newDir();
      const res = await packageTo(ctx, live, out);
      expect(res.status).toBe(200);
      // 同じ曲を 2 回配置しても、音源・動画は 1 回ずつ
      expect(await res.json()).toMatchObject({ dir: out, songs: 1, files: 5 });

      const playback = createApp({ workspace: out, aiUrl: "http://127.0.0.1:1", frontendDist: path.join(dir, "no-dist") });
      const get = (url: string) => playback.request(url);
      expect(((await (await get(`/api/lives/${live.id}`)).json()) as any).setlist).toHaveLength(2);
      expect(Buffer.from(await (await get(`${SONGS}/${song.id}/audio`)).arrayBuffer()).equals(readFileSync(wavPath))).toBe(true);
      expect((await get(`${SONGS}/${song.id}/versions/${lyric.id}/video`)).status).toBe(200);
      expect((await get(`${SONGS}/${song.id}/versions/${motion.id}/video`)).status).toBe(200);
      expect((await get(`${SONGS}/${song.id}/versions/${lighting.id}/lighting`)).status).toBe(200);
      expect((await get(`/api/lives/${live.id}/images/endLyric`)).status).toBe(200);

      const ledger = (await (await get(`${SONGS}/${song.id}/versions`)).json()) as any[];
      expect(ledger.map((v) => v.id)).toEqual([lyric.id, motion.id, lighting.id]);
      expect((await get(`${SONGS}/${song.id}/versions/${unused.id}/video`)).status).toBe(404);
      expect((await get(`${SONGS}/${song.id}/versions/${unusedLighting.id}/lighting`)).status).toBe(404);
      expect(await (await get(`${SONGS}/${song.id}`)).json()).not.toHaveProperty("lyrics");
      expect(readdirSync(path.join(out, "lives", LIVE, "songs", song.id))).not.toContain("exports");
    });

    test("必須素材が足りなければ、不足を返して何も書かない", async () => {
      const ctx = setup();
      const song = await ctx.createProject("曲");
      const live = await ctx.live();
      await putLive(ctx, live, [{ id: "a", songId: song.id, lyricVersionId: null, motionVersionId: null }]);

      const out = newDir();
      const res = await packageTo(ctx, live, out);
      expect(res.status).toBe(409);
      expect(((await res.json()) as any).problems).toEqual([
        { songName: "曲", asset: "音源", reason: "音源がありません" },
        { songName: "曲", asset: "リリック映像", reason: "バージョンが選ばれていません" },
        { songName: "曲", asset: "モーション映像", reason: "バージョンが選ばれていません" },
      ]);
      expect(existsSync(out)).toBe(false);
    });

    test("出力先は、絶対パスで、存在しないか空のフォルダだけ", async () => {
      const ctx = setup();
      const live = await ctx.live();
      expect((await packageTo(ctx, live, "relative/out")).status).toBe(422);
      expect((await packageTo(ctx, live, dir)).status).toBe(409);
      // フォーム送信など、プリフライトなしで送れる形式は受け付けない
      const simple = await ctx.app.request(`/api/lives/${live.id}/package`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify({ dir: newDir() }) });
      expect(simple.status).toBe(415);
    });

    describe("読み込み", () => {
      const playbackApp = (workspace: string) => createApp({ workspace, aiUrl: "http://127.0.0.1:1", frontendDist: path.join(dir, "no-dist") });
      const importTo = (app: ReturnType<typeof createApp>, body: unknown) =>
        app.request("/api/packages/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

      // 1 曲・2 回配置のライブを作って書き出す
      async function exported() {
        const ctx = setup();
        const song = await ctx.createProject("曲");
        await ctx.upload(song.id);
        await exportOne(ctx, song.id, SIGNATURE);
        const lyric = ((await (await registerLyric(ctx, song.id, SIGNATURE)).json()) as any).version;
        const motion = (await (await uploadMotion(ctx, song.id, motionPath)).json()) as any;
        let live = await ctx.live();
        live = await (await ctx.app.request(`/api/lives/${live.id}/images/endLyric?name=end.png`, { method: "PUT", body: "img" })).json();
        const item = (id: string) => ({ id, songId: song.id, lyricVersionId: lyric.id, motionVersionId: motion.id });
        await putLive(ctx, live, [item("a"), item("b")]);
        const pkg = newDir();
        expect((await packageTo(ctx, live, pkg)).status).toBe(200);
        return { ctx, song, lyric, motion, live, pkg };
      }

      test("空の workspace へ取り込むと、元の workspace なしで再生できる", async () => {
        const { song, lyric, motion, live, pkg } = await exported();
        const target = playbackApp(newDir());
        const res = await importTo(target, { dir: pkg });
        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({ liveId: live.id, name: "ライブ", songs: 1, files: 4 });

        expect(((await (await target.request(`/api/lives/${live.id}`)).json()) as any).setlist).toHaveLength(2);
        expect(((await (await target.request(SONGS)).json()) as any[]).map((p) => p.id)).toEqual([song.id]);
        expect((await target.request(`${SONGS}/${song.id}/audio`)).status).toBe(200);
        expect((await target.request(`${SONGS}/${song.id}/versions/${lyric.id}/video`)).status).toBe(200);
        expect((await target.request(`${SONGS}/${song.id}/versions/${motion.id}/video`)).status).toBe(200);
        expect((await target.request(`/api/lives/${live.id}/images/endLyric`)).status).toBe(200);
      });

      test("同じライブがあれば、置き換えを指定するまで取り込まず、制作側の歌詞は消さない", async () => {
        const { ctx, song, live, pkg } = await exported();
        await ctx.json("PUT", `${SONGS}/${song.id}`, { ...song, lyrics: { phrases: [] } });

        const refused = await importTo(ctx.app, { dir: pkg });
        expect(refused.status).toBe(409);
        expect(await refused.json()).toMatchObject({ code: "live-exists", name: "ライブ" });

        const res = await importTo(ctx.app, { dir: pkg, replaceLive: true });
        expect(res.status).toBe(200);
        // 素材は同じものなので、コピーし直さない
        expect(await res.json()).toMatchObject({ liveId: live.id, files: 0 });
        expect(await (await ctx.app.request(`${SONGS}/${song.id}`)).json()).toHaveProperty("lyrics");
      });

      test("同じ曲で音源が違うと、何も書かずに止める", async () => {
        const { song, live, pkg } = await exported();
        // 同じ id で、音源が違う曲が取り込み先にある
        const targetDir = newDir();
        const target = playbackApp(targetDir);
        mkdirSync(path.join(targetDir, "lives", LIVE, "songs", song.id), { recursive: true });
        writeFileSync(
          path.join(targetDir, "lives", LIVE, "songs", song.id, "project.json"),
          JSON.stringify({ schemaVersion: 4, id: song.id, name: "曲", audio: { path: "assets/audio.wav", originalName: "a.wav", durationMs: 1, sha256: "0".repeat(64) }, alignment: { offsetMs: 0, scale: 1 } }),
        );
        const res = await importTo(target, { dir: pkg });
        expect(res.status).toBe(409);
        expect(((await res.json()) as any).problems).toEqual([{ songName: "曲", asset: "音源", reason: "同じ曲ですが、音源が違います" }]);
        expect((await target.request(`/api/lives/${live.id}`)).status).toBe(404);
      });

      test("素材が欠けたフォルダ・パスが外へ出る台帳・ライブのないフォルダは取り込まない", async () => {
        const { song, lyric, pkg } = await exported();
        const targetDir = newDir();
        const target = playbackApp(targetDir);
        expect((await importTo(target, { dir: dir })).status).toBe(422);

        // 台帳の file が、曲のフォルダの外を指す
        const ledgerFile = path.join(pkg, "lives", LIVE, "songs", song.id, "versions.json");
        const ledger = JSON.parse(readFileSync(ledgerFile, "utf-8"));
        ledger.find((v: any) => v.id === lyric.id).file = "../../../escape.mp4";
        writeFileSync(ledgerFile, JSON.stringify(ledger));
        expect((await importTo(target, { dir: pkg })).status).toBe(422);

        // 動画ファイルがない
        ledger.find((v: any) => v.id === lyric.id).file = `assets/versions/${lyric.id}/missing.mp4`;
        writeFileSync(ledgerFile, JSON.stringify(ledger));
        const res = await importTo(target, { dir: pkg });
        expect(res.status).toBe(409);
        expect(((await res.json()) as any).problems).toEqual([{ songName: "曲", asset: "リリック映像", reason: "ファイルが見つかりません" }]);
        // 何も書き込まない（素材も曲も、ライブより先に書くので、ライブのフォルダごとない）
        expect(existsSync(path.join(targetDir, "lives"))).toBe(false);
      });

      test("台帳が曲の別のファイルを指す・シンボリックリンクで外のファイルを指すフォルダは取り込まない", async () => {
        const { song, lyric, pkg } = await exported();
        const targetDir = newDir();
        const target = playbackApp(targetDir);

        // 動画のフォルダの外（同じ曲の音源）を指す
        const ledgerFile = path.join(pkg, "lives", LIVE, "songs", song.id, "versions.json");
        const ledger = JSON.parse(readFileSync(ledgerFile, "utf-8"));
        const entry = ledger.find((v: any) => v.id === lyric.id);
        const original = entry.file;
        entry.file = "assets/audio.wav";
        writeFileSync(ledgerFile, JSON.stringify(ledger));
        expect((await importTo(target, { dir: pkg })).status).toBe(422);

        // 動画がエクスポートしたフォルダの外のファイルへのシンボリックリンク
        entry.file = original;
        writeFileSync(ledgerFile, JSON.stringify(ledger));
        const video = path.join(pkg, "lives", LIVE, "songs", song.id, original);
        rmSync(video);
        symlinkSync(wavPath, video);
        const res = await importTo(target, { dir: pkg });
        expect(res.status).toBe(409);
        expect(((await res.json()) as any).problems).toEqual([{ songName: "曲", asset: "リリック映像", reason: "ファイルが見つかりません" }]);
        // 何も書き込まない（素材も曲も、ライブより先に書くので、ライブのフォルダごとない）
        expect(existsSync(path.join(targetDir, "lives"))).toBe(false);
      });

      test("曲のフォルダごと、エクスポートしたフォルダの外へのシンボリックリンクなら取り込まない", async () => {
        const { song, pkg } = await exported();
        const outside = path.join(path.dirname(pkg), "outside");
        renameSync(path.join(pkg, "lives", LIVE, "songs", song.id), outside);
        symlinkSync(outside, path.join(pkg, "lives", LIVE, "songs", song.id));
        const targetDir = newDir();
        const target = playbackApp(targetDir);
        expect((await importTo(target, { dir: pkg })).status).toBe(422);
        // 何も書き込まない（素材も曲も、ライブより先に書くので、ライブのフォルダごとない）
        expect(existsSync(path.join(targetDir, "lives"))).toBe(false);
      });

      test("dir は絶対パスの JSON だけ", async () => {
        const target = playbackApp(newDir());
        expect((await importTo(target, { dir: "relative/pkg" })).status).toBe(422);
        const simple = await target.request("/api/packages/import", { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify({ dir: newDir() }) });
        expect(simple.status).toBe(415);
      });
    });
  });

  test("画面の URL は index.html を返し、存在しないファイルと API は 404", async () => {
    const dist = path.join(dir, "dist");
    mkdirSync(path.join(dist, "assets"), { recursive: true });
    writeFileSync(path.join(dist, "index.html"), "<div id=root></div>");
    writeFileSync(path.join(dist, "assets", "app.js"), "//");
    const app = createApp({ workspace: path.join(dir, "ws-dist"), aiUrl: "http://127.0.0.1:1", frontendDist: dist });
    expect(await (await app.request("/lives/x/playback")).text()).toBe("<div id=root></div>");
    expect((await app.request("/assets/app.js")).status).toBe(200);
    expect((await app.request("/assets/missing.js")).status).toBe(404);
    expect((await app.request("/api/nothing")).status).toBe(404);
  });

  test("UUID 形式でないライブ id は 404", async () => {
    const { app } = setup();
    expect((await app.request("/api/lives/..%2Fx")).status).toBe(404);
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
    expect((await json("POST", `${SONGS}/${project.id}/check`, { taps: {} })).status).toBe(409);
  });

  test("拍の検出は、音源がなければ ai に送らず 409", async () => {
    const { json, createProject } = setup();
    const project = await createProject();
    expect((await json("POST", `${SONGS}/${project.id}/beats`, {})).status).toBe(409);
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
          res.writeHead(req.url === "/jobs" || req.url === "/beats" ? 200 : 409, { "Content-Type": "application/json" });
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
      await json("PUT", `${SONGS}/${project.id}`, { ...project, lyrics });

      const res = await json("POST", `${SONGS}/${project.id}/check`, { taps: { "0-0": 100 } });

      expect(await res.json()).toEqual({ jobId: "j1" });
      expect(received).toEqual({
        audio_path: path.join(workspace, "lives", LIVE, "songs", project.id, "assets", "audio.wav"),
        sha256: audio.sha256,
        lyrics,
        taps: { "0-0": 100 },
      });
      expect((await json("POST", "/api/jobs/x/cancel", {})).status).toBe(409);
    });

    test("拍の検出は、音源のパスだけを ai に渡す", async () => {
      const { workspace, json, createProject, upload } = setup(aiUrl);
      const project = await createProject();
      await upload(project.id);

      const res = await json("POST", `${SONGS}/${project.id}/beats`, {});

      expect(res.status).toBe(200);
      expect(received).toEqual({ audio_path: path.join(workspace, "lives", LIVE, "songs", project.id, "assets", "audio.wav"), bpm: null });
    });

    test("拍の検出に BPM を渡せる。範囲外の BPM は ai に送らず 422", async () => {
      const { workspace, json, createProject, upload } = setup(aiUrl);
      const project = await createProject();
      await upload(project.id);

      expect((await json("POST", `${SONGS}/${project.id}/beats`, { bpm: 128.5 })).status).toBe(200);
      expect(received).toEqual({ audio_path: path.join(workspace, "lives", LIVE, "songs", project.id, "assets", "audio.wav"), bpm: 128.5 });
      for (const bpm of [0, 29, 301, "120"]) {
        expect((await json("POST", `${SONGS}/${project.id}/beats`, { bpm })).status).toBe(422);
      }
    });
  });
});
