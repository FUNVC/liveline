import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import yazl from "yazl";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { DEFAULT_LIVE_SETTINGS } from "@liveline/shared";
import { createApp } from "./app.ts";

const SIGNATURE = "a".repeat(64);
// 曲はライブの中に作る。テストの workspace には、このライブを 1 つ置いておく
const LIVE = "00000000-0000-4000-8000-000000000001";
const SONGS = `/api/lives/${LIVE}/songs`;
const dir = mkdtempSync(path.join(tmpdir(), "liveline-test-"));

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
  const upload = (id: string, file = wavPath) => {
    const form = new FormData();
    form.append("file", new File([readFileSync(file)], "元の曲.wav"));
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

  test("Apple Lossless の音源は、ブラウザで読める AAC にして保存する", async () => {
    const { app, workspace, createProject } = setup();
    const project = await createProject();
    const alacPath = path.join(dir, "tone-alac.m4a");
    ffmpeg("-i", wavPath, "-c:a", "alac", alacPath);
    const form = new FormData();
    form.append("file", new File([readFileSync(alacPath)], "曲.m4a"));
    const { audio } = (await (await app.request(`${SONGS}/${project.id}/audio`, { method: "POST", body: form })).json()) as any;
    expect(audio.originalName).toBe("曲.m4a");
    expect(audio.path).toBe("assets/audio.m4a");
    expect(Math.abs(audio.durationMs - 1500)).toBeLessThan(30);
    expect(readdirSync(path.join(workspace, "lives", LIVE, "songs", project.id, "assets"))).toEqual(["audio.m4a"]);
  });

  test("読み込めない音源をアップロードしても、いまの音源は残る", async () => {
    const { app, workspace, createProject, upload } = setup();
    const project = await createProject();
    await upload(project.id);
    const form = new FormData();
    form.append("file", new File(["音ではない"], "broken.wav"));
    expect((await app.request(`${SONGS}/${project.id}/audio`, { method: "POST", body: form })).status).toBe(422);
    const whole = Buffer.from(await (await app.request(`${SONGS}/${project.id}/audio`)).arrayBuffer());
    expect(whole.equals(readFileSync(wavPath))).toBe(true);
    expect(readdirSync(path.join(workspace, "lives", LIVE, "songs", project.id, "assets"))).toEqual(["audio.wav"]);
  });

  test("同じ曲への音源の登録が重なっても、記録したハッシュと置いたファイルが食い違わない", async () => {
    const { app, workspace, createProject } = setup();
    const project = await createProject();
    const other = path.join(dir, "tone-880.wav");
    ffmpeg("-f", "lavfi", "-i", "sine=frequency=880:duration=1.5", other);
    const send = (file: string) => {
      const form = new FormData();
      form.append("file", new File([readFileSync(file)], "曲.wav"));
      return Promise.resolve(app.request(`${SONGS}/${project.id}/audio`, { method: "POST", body: form }));
    };
    const results = await Promise.all([send(wavPath), send(other), send(wavPath)]);
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);

    const { audio } = (await (await app.request(`${SONGS}/${project.id}`)).json()) as any;
    const served = Buffer.from(await (await app.request(`${SONGS}/${project.id}/audio`)).arrayBuffer());
    expect(createHash("sha256").update(served).digest("hex")).toBe(audio.sha256);
    expect(readdirSync(path.join(workspace, "lives", LIVE, "songs", project.id, "assets"))).toEqual(["audio.wav"]);
  });

  test("自動保存と音源の登録が重なっても、どちらの更新も消えない", async () => {
    const { app, json, createProject, upload } = setup();
    const project = await createProject();
    const [, saved] = await Promise.all([upload(project.id), json("PUT", `${SONGS}/${project.id}`, { ...project, name: "保存中の名前" })]);
    expect(saved.status).toBe(200);
    const after = (await (await app.request(`${SONGS}/${project.id}`)).json()) as any;
    expect(after.name).toBe("保存中の名前");
    expect(after.audio.originalName).toBe("元の曲.wav");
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

describe("壊れたファイル", () => {
  const songFile = (ctx: ReturnType<typeof setup>, songId: string, name: string) => path.join(ctx.workspace, "lives", LIVE, "songs", songId, name);

  test("project.json が壊れた曲は、一覧では読めない曲として返し、ほかの曲は出す", async () => {
    const ctx = setup();
    const ok = await ctx.createProject("読める曲");
    const broken = await ctx.createProject("壊れた曲");
    for (const body of ["", "null"]) {
      writeFileSync(songFile(ctx, broken.id, "project.json"), body);
      const list = await ctx.app.request(SONGS);
      expect(list.status).toBe(200);
      const songs = (await list.json()) as any[];
      expect(songs[0]).toEqual({ id: ok.id, name: "読める曲" });
      expect(songs[1]).toMatchObject({ id: broken.id, error: expect.stringContaining("project.json が壊れています") });
    }
    const res = await ctx.app.request(`${SONGS}/${broken.id}`);
    expect(res.status).toBe(500);
    expect(((await res.json()) as any).detail).toContain("project.json が壊れています");
  });

  test("project.json の id がフォルダ名と違う曲は読めない扱いにし、別の曲を上書きしない", async () => {
    const ctx = setup();
    const a = await ctx.createProject("A");
    const b = await ctx.createProject("B");
    writeFileSync(songFile(ctx, a.id, "project.json"), JSON.stringify({ ...b, name: "A の中身" }));
    expect((await ctx.app.request(`${SONGS}/${a.id}`)).status).toBe(500);
    expect((await ctx.upload(a.id)).status).toBe(500);
    expect((await ctx.json("PUT", `${SONGS}/${a.id}`, { ...a, name: "保存" })).status).toBe(500);
    expect(JSON.parse(readFileSync(songFile(ctx, b.id, "project.json"), "utf-8")).name).toBe("B");
  });

  test("live.json の項目が欠けたライブは、一覧から消さずに読めないライブとして返す", async () => {
    const ctx = setup();
    const other = (await (await ctx.json("POST", "/api/lives", { name: "別のライブ" })).json()) as any;
    writeFileSync(path.join(ctx.workspace, "lives", LIVE, "live.json"), JSON.stringify({ id: LIVE, name: "ライブ", setlist: [] }));
    expect(await (await ctx.app.request("/api/lives")).json()).toEqual([
      { id: other.id, name: "別のライブ" },
      { id: LIVE, error: expect.stringContaining("live.json が壊れています") },
    ]);
  });

  test("台帳や project.json が壊れた曲があっても、ライブは保存できる。台帳が読めない曲のバージョンは変えられない", async () => {
    const ctx = setup();
    const song = await ctx.createProject("曲");
    const VERSION = "00000000-0000-4000-8000-0000000000cc";
    writeFileSync(songFile(ctx, song.id, "versions.json"), JSON.stringify([{ id: VERSION, kind: "motion", file: `assets/versions/${VERSION}/video.mp4` }]));
    const live = await ctx.live();
    const item = { id: "a", songId: song.id, lyricVersionId: null, motionVersionId: VERSION, lightingVersionId: null };
    const put = (name: string, setlist: unknown[]) => ctx.json("PUT", `/api/lives/${live.id}`, { name, setlist, settings: live.settings });
    expect((await put("ライブ", [item])).status).toBe(200);

    writeFileSync(songFile(ctx, song.id, "versions.json"), "[");
    expect((await put("名前を変えた", [item])).status).toBe(200);
    expect((await ctx.live()).name).toBe("名前を変えた");
    const changed = await put("ライブ", [{ ...item, motionVersionId: "00000000-0000-4000-8000-0000000000dd" }]);
    expect(changed.status).toBe(422);
    expect(((await changed.json()) as any).detail).toContain("versions.json が壊れている");

    // project.json が壊れていても、ライブにない曲とは扱わない
    writeFileSync(songFile(ctx, song.id, "project.json"), "");
    expect((await put("ライブ", [item])).status).toBe(200);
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

  test("同じ書き出しの連結が重なっても順番に行い、済んでいれば連結し直さない", async () => {
    const { app, workspace, json, createProject, upload } = setup();
    const project = await createProject("曲");
    await upload(project.id);
    const base = `${SONGS}/${project.id}/exports/${SIGNATURE}`;
    const segment = path.join(dir, `concurrent-${project.id}.mp4`);
    makeSegment(segment, "red");
    await app.request(`${base}/segments/0`, { method: "PUT", body: readFileSync(segment) });

    const finish = () => Promise.resolve(json("POST", `${base}/finish`, { count: 1, durationMs: 1000 }));
    const results = await Promise.all([finish(), finish()]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(readdirSync(path.join(workspace, "lives", LIVE, "songs", project.id, "exports", SIGNATURE))).toEqual(["video.mp4"]);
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

  const redStep = { envelope: "hold", select: "chase", direction: "right", palette: "single", speed: 0.25, color: [255, 0, 0], color2: [0, 0, 255], pulseOn: false, pulseSpeed: 4, colorRhythm: 0, brightness: 1 };
  const movingStep = { ...redStep, motion: "sweep", pan: 0, tilt: 30, range: 20 };
  // レーンは、拍を 2 つに分けたマスごとに演出を持つ
  const perBeat = (steps: unknown[]) => steps.flatMap((step) => [step, step]);
  const lightingData = (extra: Record<string, unknown> = {}, lanes: Record<string, unknown> = {}) => ({
    schemaVersion: 7,
    audioSha256: "c".repeat(64),
    bpm: 120,
    beats: [0.5, 1, 1.5],
    beatsPerBar: 4,
    firstBarBeat: 0,
    lanes: {
      parLight: perBeat([null, redStep, null]),
      panelFx: perBeat([redStep, null, null]),
      starLed: perBeat([null, null, null]),
      movingLed: perBeat([null, movingStep, null]),
      ...lanes,
    },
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

  test("外で作ったリリックビデオは大きさを問わず取り込め、書き出しとは別のバージョンになる", async () => {
    const ctx = setup();
    const song = await ctx.createProject("曲");
    const importLyric = (file: string, name = "lyric.mp4") =>
      ctx.app.request(`${SONGS}/${song.id}/versions/lyric/import?name=${encodeURIComponent(name)}`, { method: "POST", body: readFileSync(file) });

    const res = await importLyric(motionPath);
    expect(res.status).toBe(200);
    const version = (await res.json()) as any;
    expect(version).toMatchObject({ kind: "lyric", source: "import", name: "lyric.mp4", width: 1920, height: 1080 });
    expect(version.signature).toBeUndefined();
    expect(version.sceneHash).toBeUndefined();
    expect((await ctx.app.request(`${SONGS}/${song.id}/versions/${version.id}/video`)).status).toBe(200);

    expect((await importLyric(wavPath)).status).toBe(422);
    expect((await importLyric(motionPath, "lyric.txt")).status).toBe(422);

    // 同じ書き出しの二重登録の判定は、取り込んだものに影響されない
    await ctx.upload(song.id);
    await exportOne(ctx, song.id, SIGNATURE);
    const exported = (await (await registerLyric(ctx, song.id, SIGNATURE)).json()) as any;
    expect(exported).toMatchObject({ created: true, version: { source: "export" } });
  });

  test("モーション映像は、照明入りかどうかをバージョンごとに持つ", async () => {
    const ctx = setup();
    const song = await ctx.createProject("曲");
    const lit = (await (await ctx.app.request(`${SONGS}/${song.id}/versions/motion?name=lit.mp4&lit=1`, { method: "POST", body: readFileSync(motionPath) })).json()) as any;
    const plain = (await (await uploadMotion(ctx, song.id, motionPath)).json()) as any;
    expect(lit.lit).toBe(true);
    expect(plain.lit).toBe(false);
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

    const step = { envelope: "hold", select: "chase", direction: "right", palette: "single", speed: 1, color: [0, 0, 0], color2: [0, 0, 0], pulseOn: false, pulseSpeed: 4, colorRhythm: 0, brightness: 1 };
    const par = (steps: unknown[]) => lightingData({}, { parLight: perBeat(steps) });
    for (const bad of [
      lightingData({ schemaVersion: 2 }),
      lightingData({ audioSha256: "x" }),
      lightingData({ bpm: 20 }),
      lightingData({ bpm: "120" }),
      lightingData({ beats: [1, 1, 2] }),
      lightingData({ firstBarBeat: 3 }),
      lightingData({ beatsPerBar: 0 }),
      lightingData({ lanes: undefined }),
      lightingData({}, { parLight: [null] }),
      // 拍ごとの長さ（マスに分ける前）は受け付けない
      lightingData({}, { parLight: [null, redStep, null] }),
      lightingData({}, { movingLed: [null] }),
      lightingData({}, { panelFx: undefined }),
      par([null, { ...step, envelope: "strobe" }, null]),
      par([null, { ...step, select: "spiral" }, null]),
      par([null, { ...step, direction: "up" }, null]),
      par([null, { ...step, palette: undefined }, null]),
      par([null, { ...step, color: [256, 0, 0] }, null]),
      par([null, { ...step, color2: undefined }, null]),
      par([null, { ...step, pulseOn: 1 }, null]),
      par([null, { ...step, pulseSpeed: -1 }, null]),
      par([null, { ...step, brightness: 1.5 }, null]),
      lightingData({}, { movingLed: perBeat([null, { ...movingStep, motion: "spin" }, null]) }),
      lightingData({}, { movingLed: perBeat([null, { ...movingStep, pan: "0" }, null]) }),
      lightingData({}, { movingLed: perBeat([null, redStep, null]) }),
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

    const item = { id: "item-1", songId: song.id, lyricVersionId: null, motionVersionId: motion.id, lightingVersionId: null, lyricOffsetMs: 0, motionOffsetMs: -250 };
    const saved = await ctx.json("PUT", `/api/lives/${live.id}`, { name: "ライブ", setlist: [item], settings: live.settings });
    expect(saved.status).toBe(200);

    await uploadMotion(ctx, song.id, motionPath);
    await exportOne(ctx, song.id, SIGNATURE);
    await registerLyric(ctx, song.id, SIGNATURE);

    expect(((await (await ctx.app.request(`/api/lives/${live.id}`)).json()) as any).setlist).toEqual([item]);
    expect(await (await ctx.app.request("/api/lives")).json()).toEqual([{ id: live.id, name: "ライブ" }]);
  });

  test("開始オフセットは数値だけを受け付け、無い項目は 0 で埋める", async () => {
    const ctx = setup();
    const song = await ctx.createProject("曲");
    const live = await ctx.live();
    const put = (extra: object) =>
      ctx.json("PUT", `/api/lives/${live.id}`, {
        name: "ライブ",
        setlist: [{ id: "a", songId: song.id, lyricVersionId: null, motionVersionId: null, lightingVersionId: null, ...extra }],
        settings: live.settings,
      });
    expect((await put({ lyricOffsetMs: "100" })).status).toBe(422);
    expect((await put({ motionOffsetMs: null })).status).toBe(422);
    expect((await put({})).status).toBe(200);
    expect(((await (await ctx.app.request(`/api/lives/${live.id}`)).json()) as any).setlist[0]).toMatchObject({ lyricOffsetMs: 0, motionOffsetMs: 0 });
  });

  test("セットリストの 1 項目だけを変えられ、続けて変えても前の変更が消えない。id と songId は変えない", async () => {
    const ctx = setup();
    const song = await ctx.createProject("曲");
    const live = await ctx.live();
    const motion = (await (await uploadMotion(ctx, song.id, motionPath)).json()) as any;
    const item = { id: "a", songId: song.id, lyricVersionId: null, motionVersionId: null, lightingVersionId: null, lyricOffsetMs: 0, motionOffsetMs: 0 };
    await ctx.json("PUT", `/api/lives/${live.id}`, { name: "ライブ", setlist: [item], settings: live.settings });
    const patch = (itemId: string, body: unknown) => Promise.resolve(ctx.json("PATCH", `/api/lives/${live.id}/setlist/${itemId}`, body));

    const [first, second] = await Promise.all([patch("a", { motionVersionId: motion.id }), patch("a", { lyricOffsetMs: 120, id: "b", songId: "x" })]);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(((await second.json()) as any).setlist).toEqual([{ ...item, motionVersionId: motion.id, lyricOffsetMs: 120 }]);

    expect((await patch("missing", { lyricOffsetMs: 0 })).status).toBe(404);
    expect((await patch("a", { lyricVersionId: motion.id })).status).toBe(422);
    expect((await patch("a", { motionOffsetMs: "1" })).status).toBe(422);
    expect((await ctx.live()).setlist).toEqual([{ ...item, motionVersionId: motion.id, lyricOffsetMs: 120 }]);
  });

  test("同じ曲の 2 回目の配置・存在しない曲・バージョン、種類違いのバージョンは保存できない", async () => {
    const ctx = setup();
    const song = await ctx.createProject("曲");
    const live = await ctx.live();
    const motion = (await (await uploadMotion(ctx, song.id, motionPath)).json()) as any;
    const put = (setlist: unknown[]) => ctx.json("PUT", `/api/lives/${live.id}`, { name: "ライブ", setlist, settings: live.settings });
    const item = (id: string, extra = {}) => ({ id, songId: song.id, lyricVersionId: null, motionVersionId: null, lightingVersionId: null, ...extra });
    const lighting = (await (await registerLighting(ctx, song.id)).json()) as any;
    const missing = "00000000-0000-4000-8000-000000000000";

    expect((await put([item("a"), item("b")])).status).toBe(422);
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
    expect((await put({ address: 509, delayMs: 30, fadeMs: 200 })).status).toBe(200);
    expect((await ctx.live()).settings.outputs.fixtures.a).toEqual({ address: 509, delayMs: 30, fadeMs: 200 });
    // セットリストの保存は、出力の設定を古い値に戻さない
    await ctx.json("PUT", `/api/lives/${live.id}`, { name: "ライブ", setlist: [], settings: live.settings });
    expect((await ctx.live()).settings.outputs.fixtures.a).toEqual({ address: 509, delayMs: 30, fadeMs: 200 });
    expect((await put({ address: 510, delayMs: 0, fadeMs: 0 })).status).toBe(422);
    expect((await put({ address: 0, delayMs: 0, fadeMs: 0 })).status).toBe(422);
    expect((await put({ address: null, delayMs: -1, fadeMs: 0 })).status).toBe(422);
    expect((await put({ address: null, delayMs: 0, fadeMs: -1 })).status).toBe(422);
    const putBrightness = (lyricBrightness: unknown) => ctx.json("PUT", `/api/lives/${live.id}/outputs`, { ...outputs, lyricBrightness });
    expect((await putBrightness(0.5)).status).toBe(200);
    expect((await ctx.live()).settings.outputs.lyricBrightness).toBe(0.5);
    expect((await putBrightness(1.1)).status).toBe(422);
    expect((await putBrightness(undefined)).status).toBe(422);
    const putFade = (fadeCorrection: unknown) => ctx.json("PUT", `/api/lives/${live.id}/outputs`, { ...outputs, fadeCorrection });
    expect(live.settings.outputs.fadeCorrection).toBe(true);
    expect((await putFade(false)).status).toBe(200);
    expect((await ctx.live()).settings.outputs.fadeCorrection).toBe(false);
    expect((await putFade("off")).status).toBe(422);
    expect((await putFade(undefined)).status).toBe(422);
  });

  test("ライトのオン・オフを保存し、不正な値は受け付けない", async () => {
    const ctx = setup();
    const live = await ctx.live();
    const { outputs } = live.settings;
    const lightingEnabled = { parLight: false, panelFx: true, starLed: false, movingLed: false };
    const put = (value: unknown) => ctx.json("PUT", `/api/lives/${live.id}/outputs`, { ...outputs, lightingEnabled: value });
    expect(outputs.lightingEnabled).toEqual({ parLight: true, panelFx: true, starLed: true, movingLed: true });
    expect((await put(lightingEnabled)).status).toBe(200);
    expect((await ctx.live()).settings.outputs.lightingEnabled).toEqual(lightingEnabled);
    expect((await put({ ...lightingEnabled, panelFx: "off" })).status).toBe(422);
    expect((await put({ parLight: true })).status).toBe(422);
  });

  test("ライトのオン・オフがない保存済みライブは全種類オンで読み込む", async () => {
    const ctx = setup();
    const live = await ctx.live();
    const { lightingEnabled, ...outputs } = live.settings.outputs;
    writeFileSync(path.join(ctx.workspace, "lives", LIVE, "live.json"), JSON.stringify({ ...live, settings: { ...live.settings, outputs } }));
    expect((await ctx.live()).settings.outputs.lightingEnabled).toEqual(lightingEnabled);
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
    const packageTo = (ctx: ReturnType<typeof setup>, live: any, to: string) => ctx.json("POST", `/api/lives/${live.id}/package`, { file: to });
    const newZip = () => path.join(mkdtempSync(path.join(dir, "pkg-")), "live.zip");
    const importTo = (app: ReturnType<typeof createApp>, body: unknown) =>
      app.request("/api/packages/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const emptyTarget = () => {
      const workspace = mkdtempSync(path.join(dir, "ws-"));
      return { workspace, app: createApp({ workspace, aiUrl: "http://127.0.0.1:1", frontendDist: path.join(dir, "no-dist") }) };
    };

    // セットリストに入れた曲と入れていない曲、選んでいない過去バージョン、制作データ、書き出しの作業ファイルがあるライブ
    async function populated() {
      const ctx = setup();
      const song = await ctx.createProject("曲");
      await ctx.upload(song.id);
      await ctx.json("PUT", `${SONGS}/${song.id}`, { ...song, lyrics: { phrases: [] } });
      await exportOne(ctx, song.id, SIGNATURE);
      const lyric = ((await (await registerLyric(ctx, song.id, SIGNATURE)).json()) as any).version;
      const motion = (await (await uploadMotion(ctx, song.id, motionPath)).json()) as any;
      const unused = (await (await uploadMotion(ctx, song.id, motionPath)).json()) as any;
      const unlisted = await ctx.createProject("セットリスト外の曲");
      await ctx.upload(unlisted.id);
      let live = await ctx.live();
      live = await (await ctx.app.request(`/api/lives/${live.id}/images/endLyric?name=end.png`, { method: "PUT", body: "img" })).json();
      await putLive(ctx, live, [{ id: "a", songId: song.id, lyricVersionId: lyric.id, motionVersionId: motion.id }]);
      return { ctx, song, unlisted, lyric, unused, live };
    }

    test("使用中の曲・素材と制作データだけ入り、元のライブを変えずに別の workspace へ取り込める", async () => {
      const { ctx, song, unlisted, lyric, unused, live } = await populated();
      const zip = newZip();
      const res = await packageTo(ctx, live, zip);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ file: zip, songs: 1 });

      const { app: target } = emptyTarget();
      const imported = await importTo(target, { file: zip });
      expect(imported.status).toBe(200);
      expect(await imported.json()).toMatchObject({ liveId: live.id, name: "ライブ", songs: 1 });

      expect(((await (await target.request(`/api/lives/${live.id}`)).json()) as any).setlist).toHaveLength(1);
      expect(((await (await target.request(SONGS)).json()) as any[]).map((p) => p.id).sort()).toEqual([song.id]);
      expect(await (await target.request(`${SONGS}/${song.id}`)).json()).toHaveProperty("lyrics");
      expect(Buffer.from(await (await target.request(`${SONGS}/${song.id}/audio`)).arrayBuffer()).equals(readFileSync(wavPath))).toBe(true);
      expect((await target.request(`${SONGS}/${song.id}/versions/${lyric.id}/video`)).status).toBe(200);
      expect((await target.request(`${SONGS}/${song.id}/versions/${unused.id}/video`)).status).toBe(404);
      expect((await ctx.app.request(`${SONGS}/${song.id}/versions/${unused.id}/video`)).status).toBe(200);
      expect((await ctx.app.request(`${SONGS}/${unlisted.id}/audio`)).status).toBe(200);
      const ledger = await (await target.request(`${SONGS}/${song.id}/versions`)).json() as any[];
      expect(ledger.map((v) => v.id)).not.toContain(unused.id);
      expect((await target.request(`/api/lives/${live.id}/images/endLyric`)).status).toBe(200);
    });

    test("最新の映像・照明だけ含め、未選択の種類は含めない", async () => {
      const { ctx, song, live, lyric, unused } = await populated();
      const lighting = await (await registerLighting(ctx, song.id)).json() as any;
      expect((await putLive(ctx, live, [{ id: "a", songId: song.id, lyricVersionId: "latest", motionVersionId: "latest", lightingVersionId: "latest" }])).status).toBe(200);
      const zip = newZip();
      expect((await packageTo(ctx, live, zip)).status).toBe(200);
      const target = emptyTarget();
      expect((await importTo(target.app, { file: zip })).status).toBe(200);
      expect((await (await target.app.request(`${SONGS}/${song.id}/versions`)).json() as any[]).map((v) => v.id)).toEqual([lyric.id, unused.id, lighting.id]);
      expect(await (await target.app.request(`${SONGS}/${song.id}/versions/${lighting.id}/lighting`)).json()).toEqual(lightingData());
      await putLive(ctx, live, [{ id: "a", songId: song.id, lyricVersionId: null, motionVersionId: null }]);
      expect((await packageTo(ctx, live, zip)).status).toBe(200);
      expect((await importTo(target.app, { file: zip, replaceLive: true })).status).toBe(200);
      expect(await (await target.app.request(`${SONGS}/${song.id}/versions`)).json()).toEqual([]);
      expect(readdirSync(path.join(target.workspace, "lives", LIVE, "songs", song.id, "assets"))).toEqual(["audio.wav"]);
    });

    test("songs で選んだ曲だけ、セットリストにも中身にも入る。ない項目や空の指定は断る", async () => {
      const { ctx, song, unlisted, live } = await populated();
      expect((await putLive(ctx, live, [{ id: "a", songId: song.id }, { id: "b", songId: unlisted.id }])).status).toBe(200);
      const exportSongs = async (songs: unknown, to = newZip()) => ({ res: await ctx.json("POST", `/api/lives/${live.id}/package`, { file: to, songs }), zip: to });

      const { res, zip } = await exportSongs([{ itemId: "b" }]);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ songs: 1 });
      const target = emptyTarget();
      expect((await importTo(target.app, { file: zip })).status).toBe(200);
      expect(((await (await target.app.request(`/api/lives/${live.id}`)).json()) as any).setlist.map((item: any) => item.id)).toEqual(["b"]);
      expect(((await (await target.app.request(SONGS)).json()) as any[]).map((p) => p.id)).toEqual([unlisted.id]);

      // 元のライブのセットリストは変わらない
      expect((await ctx.live()).setlist.map((item: any) => item.id)).toEqual(["a", "b"]);
      expect((await exportSongs([{ itemId: "a" }, { itemId: "c" }])).res.status).toBe(422);
      expect((await exportSongs([])).res.status).toBe(422);
      expect((await exportSongs("a")).res.status).toBe(422);
      expect((await exportSongs([{ itemId: "a", audio: "no" }])).res.status).toBe(422);
      expect((await exportSongs([{ itemId: "a", versionIds: ["no-such"] }])).res.status).toBe(422);
      // 指定しなければ全曲
      expect(await (await ctx.json("POST", `/api/lives/${live.id}/package`, { file: newZip() })).json()).toMatchObject({ songs: 2 });
    });

    test("要素を選んで書き出すと、音源と選ばなかったバージョンは入らない", async () => {
      const { ctx, song, live, lyric, unused } = await populated();
      const zip = newZip();
      const res = await ctx.json("POST", `/api/lives/${live.id}/package`, { file: zip, songs: [{ itemId: "a", audio: false, versionIds: [unused.id] }] });
      expect(res.status).toBe(200);
      const target = emptyTarget();
      expect((await importTo(target.app, { file: zip })).status).toBe(200);
      expect((await target.app.request(`${SONGS}/${song.id}/audio`)).status).toBe(404);
      expect(((await (await target.app.request(`${SONGS}/${song.id}/versions`)).json()) as any[]).map((v) => v.id)).toEqual([unused.id]);
      expect(((await (await target.app.request(`${SONGS}/${song.id}/versions`)).json()) as any[]).map((v) => v.id)).not.toContain(lyric.id);
    });

    describe("同期（同じライブがすでにあるとき）", () => {
      const post = (app: ReturnType<typeof createApp>, url: string, body: unknown) =>
        app.request(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const inspect = async (app: ReturnType<typeof createApp>, file: string) => (await (await post(app, "/api/packages/inspect", { file })).json()) as any;
      const merge = (app: ReturnType<typeof createApp>, file: string, keys: string[]) => post(app, "/api/packages/merge", { file, keys });
      const keysOf = (diff: any) => [...diff.live, ...diff.songs.flatMap((s: any) => s.elements)].map((e: any) => e.key);

      // 送り側のライブを書き出して、受け取り側に取り込んだ状態
      async function synced() {
        const base = await populated();
        const zip = newZip();
        expect((await packageTo(base.ctx, base.live, zip)).status).toBe(200);
        const target = emptyTarget();
        expect((await importTo(target.app, { file: zip })).status).toBe(200);
        return { ...base, target };
      }

      test("同じ内容なら違いはなく、変えた要素だけが挙がる", async () => {
        const { ctx, song, live, target } = await synced();
        const same = newZip();
        expect((await packageTo(ctx, live, same)).status).toBe(200);
        expect(await inspect(target.app, same)).toMatchObject({ live: [], songs: [], unchangedSongs: 1 });

        // 送り側で、歌詞のデータと照明を変える
        expect((await ctx.json("PUT", `${SONGS}/${song.id}`, { ...song, lyrics: { phrases: [] }, chorusSections: [{ startMs: 0, endMs: 1000 }] })).status).toBe(200);
        const lighting = (await (await registerLighting(ctx, song.id)).json()) as any;
        const changed = newZip();
        expect((await packageTo(ctx, live, changed)).status).toBe(200);
        const diff = await inspect(target.app, changed);
        expect(diff.unchangedSongs).toBe(0);
        const keys = keysOf(diff);
        // 照明のバージョンは「選んでいるもの」でないので、書き出しに入れていない
        expect(keys).toEqual([`song:${song.id}:data:lyrics`]);

        const withLighting = newZip();
        expect((await ctx.json("POST", `/api/lives/${live.id}/package`, { file: withLighting, songs: [{ itemId: "a", audio: false, versionIds: [lighting.id] }] })).status).toBe(200);
        const diff2 = await inspect(target.app, withLighting);
        expect(keysOf(diff2).sort()).toEqual([`song:${song.id}:data:lyrics`, `song:${song.id}:version:${lighting.id}`].sort());
        expect(diff2.songs[0].elements.find((e: any) => e.key.endsWith(lighting.id))).toMatchObject({ state: "new", suggested: true, label: expect.stringContaining("照明") });
      });

      test("選んだ要素だけ取り込み、置き換えたファイルは退避する", async () => {
        const { ctx, song, live, target } = await synced();
        expect((await ctx.json("PUT", `${SONGS}/${song.id}`, { ...song, lyrics: { phrases: [] }, chorusSections: [{ startMs: 0, endMs: 1000 }] })).status).toBe(200);
        const lighting = (await (await registerLighting(ctx, song.id)).json()) as any;
        const fresh = await ctx.live();
        expect((await putLive(ctx, fresh, fresh.setlist.map((item: any) => ({ ...item, lightingVersionId: lighting.id })))).status).toBe(200);
        const zip = newZip();
        expect((await ctx.json("POST", `/api/lives/${live.id}/package`, { file: zip, songs: [{ itemId: "a", audio: false, versionIds: [lighting.id] }] })).status).toBe(200);
        const before = await (await target.app.request(`${SONGS}/${song.id}`)).json();

        const keys = keysOf(await inspect(target.app, zip));
        expect(keys).toContain(`song:${song.id}:item`);
        // バージョンを取り込まずに、それを選ぶ設定だけ取り込むことはできない
        expect((await merge(target.app, zip, [`song:${song.id}:item`])).status).toBe(422);
        expect((await merge(target.app, zip, ["song:x:audio"])).status).toBe(422);
        expect(await (await target.app.request(`${SONGS}/${song.id}`)).json()).toEqual(before);

        const done = await merge(target.app, zip, [`song:${song.id}:item`, `song:${song.id}:version:${lighting.id}`]);
        expect(done.status).toBe(200);
        const { applied, backup } = (await done.json()) as any;
        expect(applied).toBe(2);
        expect(readdirSync(backup)).toContain("live.json");
        expect(((await (await target.app.request(`${SONGS}/${song.id}/versions`)).json()) as any[]).map((v) => v.id)).toContain(lighting.id);
        expect(((await (await target.app.request(`/api/lives/${live.id}`)).json()) as any).setlist[0].lightingVersionId).toBe(lighting.id);
        // 選ばなかった歌詞のデータは、そのまま
        expect(await (await target.app.request(`${SONGS}/${song.id}`)).json()).toEqual(before);
        expect(await (await target.app.request(`${SONGS}/${song.id}/versions/${lighting.id}/lighting`)).json()).toEqual(lightingData());

        // 取り込んだあとは、同じ zip との違いがなくなる
        expect(keysOf(await inspect(target.app, zip))).toEqual([`song:${song.id}:data:lyrics`]);
        const lyrics = await merge(target.app, zip, [`song:${song.id}:data:lyrics`]);
        expect(lyrics.status).toBe(200);
        expect(await (await target.app.request(`${SONGS}/${song.id}`)).json()).toMatchObject({ chorusSections: [{ startMs: 0, endMs: 1000 }], audio: (before as any).audio });
        expect(readdirSync(((await lyrics.json()) as any).backup)).toContain("songs");
      });

      test("新しい曲は曲ごと足せて、セットリストの構成は曲を消さずに揃えられる", async () => {
        const { ctx, song, unlisted, live, target } = await synced();
        expect((await putLive(ctx, live, [{ id: "b", songId: unlisted.id }, { id: "a", songId: song.id }])).status).toBe(200);
        const zip = newZip();
        expect((await packageTo(ctx, await ctx.live(), zip)).status).toBe(200);
        const diff = await inspect(target.app, zip);
        expect(keysOf(diff)).toEqual(expect.arrayContaining([`song:${unlisted.id}:new`, "live:structure"]));

        const done = await merge(target.app, zip, [`song:${unlisted.id}:new`, "live:structure"]);
        expect(done.status).toBe(200);
        expect(((await (await target.app.request(`/api/lives/${live.id}`)).json()) as any).setlist.map((item: any) => item.songId)).toEqual([unlisted.id, song.id]);
        expect((await target.app.request(`${SONGS}/${unlisted.id}/audio`)).status).toBe(200);

        // 曲が外れる構成は、外れる曲を知らせ、最初は選ばない。曲そのものは消えない
        const partial = newZip();
        expect((await ctx.json("POST", `/api/lives/${live.id}/package`, { file: partial, songs: [{ itemId: "a" }] })).status).toBe(200);
        const structure = (await inspect(target.app, partial)).live.find((e: any) => e.key === "live:structure");
        expect(structure).toMatchObject({ suggested: false, detail: expect.stringContaining("セットリスト外の曲") });
        expect((await merge(target.app, partial, ["live:structure"])).status).toBe(200);
        expect(((await (await target.app.request(`/api/lives/${live.id}`)).json()) as any).setlist.map((item: any) => item.songId)).toEqual([song.id]);
        expect((await target.app.request(`${SONGS}/${unlisted.id}/audio`)).status).toBe(200);
      });

      test("音源は、変わったときだけ差し替わり、古い音源は退避される", async () => {
        const { ctx, song, live, target } = await synced();
        const otherWav = path.join(dir, "other.wav");
        await ffmpeg("-f", "lavfi", "-i", "sine=frequency=880:duration=1.5", otherWav);
        const zip0 = newZip();
        expect((await packageTo(ctx, live, zip0)).status).toBe(200);
        expect(await inspect(target.app, zip0)).toMatchObject({ songs: [], unchangedSongs: 1 });

        await ctx.upload(song.id, otherWav);
        const zip = newZip();
        expect((await packageTo(ctx, live, zip)).status).toBe(200);
        const audioKey = `song:${song.id}:audio`;
        expect(keysOf(await inspect(target.app, zip))).toContain(audioKey);
        const done = await merge(target.app, zip, [audioKey]);
        expect(done.status).toBe(200);
        expect(Buffer.from(await (await target.app.request(`${SONGS}/${song.id}/audio`)).arrayBuffer()).equals(readFileSync(otherWav))).toBe(true);
        const backup = ((await done.json()) as any).backup as string;
        expect(readdirSync(path.join(backup, "songs", song.id, "assets"))).toEqual(expect.arrayContaining(["audio.wav"]));
      });

      test("zip のほうが新しい要素だけ、最初に選ばれる", async () => {
        const { ctx, song, live, target } = await synced();
        expect((await ctx.json("PUT", `${SONGS}/${song.id}`, { ...song, lyrics: { phrases: [] }, chorusSections: [{ startMs: 0, endMs: 1000 }] })).status).toBe(200);
        const zip = newZip();
        expect((await packageTo(ctx, live, zip)).status).toBe(200);
        const projectFile = path.join(target.workspace, "lives", live.id, "songs", song.id, "project.json");
        const lyricsOf = async () => (await inspect(target.app, zip)).songs[0].elements.find((e: any) => e.key.endsWith("data:lyrics"));
        const past = new Date("2000-01-01");
        const future = new Date("2100-01-01");
        utimesSync(projectFile, past, past);
        expect(await lyricsOf()).toMatchObject({ state: "different", suggested: true });
        utimesSync(projectFile, future, future);
        expect(await lyricsOf()).toMatchObject({ suggested: false });
      });

      test("同期の取り込みは、zip でないものや別の形の zip を断る", async () => {
        const { target } = await synced();
        const bad = path.join(dir, "bad.zip");
        writeFileSync(bad, "not a zip");
        expect((await post(target.app, "/api/packages/inspect", { file: bad })).status).toBe(422);
        expect((await post(target.app, "/api/packages/merge", { file: bad, keys: [] })).status).toBe(422);
        expect((await post(target.app, "/api/packages/merge", { file: bad, keys: "x" })).status).toBe(422);
        expect((await post(target.app, "/api/packages/inspect", { file: "relative.zip" })).status).toBe(422);
      });
    });

    test("書き出しの作業ファイルは入らない", async () => {
      const { ctx, song, live } = await populated();
      expect(readdirSync(path.join(ctx.workspace, "lives", LIVE, "songs", song.id))).toContain("exports");
      const zip = newZip();
      expect((await packageTo(ctx, live, zip)).status).toBe(200);

      const target = emptyTarget();
      expect((await importTo(target.app, { file: zip })).status).toBe(200);
      expect(readdirSync(path.join(target.workspace, "lives", LIVE, "songs", song.id))).not.toContain("exports");
    });

    test("file は、絶対パスの .zip だけ。フォーム送信など、プリフライトなしで送れる形式は受け付けない", async () => {
      const ctx = setup();
      const live = await ctx.live();
      expect((await packageTo(ctx, live, "relative/out.zip")).status).toBe(422);
      expect((await packageTo(ctx, live, path.join(dir, "out.tar"))).status).toBe(422);
      const simple = await ctx.app.request(`/api/lives/${live.id}/package`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify({ file: newZip() }) });
      expect(simple.status).toBe(415);
      expect((await importTo(emptyTarget().app, { file: "relative/in.zip" })).status).toBe(422);
    });

    test("既存の zip へ書き出すと上書きし、書き出しに失敗しても途中のファイルを残さない", async () => {
      const ctx = setup();
      const live = await ctx.live();
      const zip = newZip();
      writeFileSync(zip, "古い内容");
      expect((await packageTo(ctx, live, zip)).status).toBe(200);
      expect((await importTo(emptyTarget().app, { file: zip })).status).toBe(200);

      // 書き込み先のフォルダがない
      const missing = path.join(dir, "missing-dir", "live.zip");
      expect((await packageTo(ctx, live, missing)).status).toBe(500);
    });

    test("ライブのファイルを読めないとき、server は落ちずに 500 を返し、途中のファイルを残さない", async () => {
      const ctx = setup();
      const live = await ctx.live();
      const image = await (await ctx.app.request(`/api/lives/${live.id}/images/endLyric?name=end.png`, { method: "PUT", body: "img" })).json() as any;
      const unreadable = path.join(ctx.workspace, "lives", LIVE, "images", image.settings.images.endLyric);
      chmodSync(unreadable, 0);
      const zip = newZip();
      expect((await packageTo(ctx, live, zip)).status).toBe(500);
      expect(readdirSync(path.dirname(zip))).toEqual([]);
    });

    test("エクスポート中のライブへの書き込みは、エクスポートが終わるまで待つ", async () => {
      const { ctx, live } = await populated();
      const order: string[] = [];
      const exporting = Promise.resolve(packageTo(ctx, live, newZip())).then(() => order.push("export"));
      const saving = Promise.resolve(ctx.json("PUT", `/api/lives/${live.id}`, { name: "保存", setlist: [], settings: live.settings })).then(() => order.push("save"));
      await Promise.all([exporting, saving]);
      expect(order).toEqual(["export", "save"]);
    });

    test("同じライブがあれば置き換えを指定するまで取り込まず、置き換えるとフォルダごと入れ替わる", async () => {
      const { ctx, song, live } = await populated();
      const zip = newZip();
      expect((await packageTo(ctx, live, zip)).status).toBe(200);
      // エクスポートのあとに、この workspace だけにある曲を足す
      const later = await ctx.createProject("あとから足した曲");

      const refused = await importTo(ctx.app, { file: zip });
      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({ code: "live-exists", name: "ライブ" });
      expect(((await (await ctx.app.request(SONGS)).json()) as any[]).map((p) => p.id)).toContain(later.id);

      expect((await importTo(ctx.app, { file: zip, replaceLive: true })).status).toBe(200);
      expect(((await (await ctx.app.request(SONGS)).json()) as any[]).map((p) => p.id)).not.toContain(later.id);
      expect((await ctx.app.request(`${SONGS}/${song.id}/audio`)).status).toBe(200);
      // 入れ替え前のフォルダが残らない
      expect(readdirSync(path.join(ctx.workspace, "lives"))).toEqual([LIVE]);
    });

    test("live.json が壊れたライブも、置き換えを指定すれば取り込んで直せる", async () => {
      const { ctx, live } = await populated();
      const zip = newZip();
      expect((await packageTo(ctx, live, zip)).status).toBe(200);
      writeFileSync(path.join(ctx.workspace, "lives", LIVE, "live.json"), "");

      expect((await importTo(ctx.app, { file: zip })).status).toBe(409);
      expect((await importTo(ctx.app, { file: zip, replaceLive: true })).status).toBe(200);
      expect((await ctx.app.request(`/api/lives/${LIVE}`)).status).toBe(200);
    });

    test("zip でないファイル・live.json のない zip・ライブ id が不正な zip は取り込まない", async () => {
      const target = emptyTarget().app;
      const notZip = path.join(dir, "not.zip");
      writeFileSync(notZip, "zip ではない");
      expect((await importTo(target, { file: notZip })).status).toBe(422);

      const zipOf = (entries: Record<string, string>) => {
        const file = newZip();
        const zip = new yazl.ZipFile();
        for (const [name, body] of Object.entries(entries)) zip.addBuffer(Buffer.from(body), name);
        zip.end();
        return pipeline(zip.outputStream, createWriteStream(file)).then(() => file);
      };
      expect((await importTo(target, { file: await zipOf({ "songs/x/a.txt": "a" }) })).status).toBe(422);
      expect((await importTo(target, { file: await zipOf({ "live.json": JSON.stringify({ id: "../x", name: "ライブ" }) }) })).status).toBe(422);
    });

    test("台帳や曲の音源が、決まった場所の外のファイルを指す zip は取り込まない", async () => {
      const SONG = "00000000-0000-4000-8000-0000000000aa";
      const VERSION = "00000000-0000-4000-8000-0000000000bb";
      const zipOf = async (entries: [string, string][]) => {
        const file = newZip();
        const zip = new yazl.ZipFile();
        for (const [name, body] of entries) zip.addBuffer(Buffer.from(body), name);
        zip.end();
        await pipeline(zip.outputStream, createWriteStream(file));
        return file;
      };
      const live = { id: LIVE, name: "ライブ", setlist: [], settings: DEFAULT_LIVE_SETTINGS };
      const liveJson: [string, string] = ["live.json", JSON.stringify(live)];
      const ledger = (file: string): [string, string] => [`songs/${SONG}/versions.json`, JSON.stringify([{ id: VERSION, kind: "motion", file }])];
      const audio = { path: "assets/audio.wav", originalName: "曲.wav", durationMs: 1500, sha256: "a".repeat(64) };
      const project = (extra: object = {}): [string, string] => [`songs/${SONG}/project.json`, JSON.stringify({ id: SONG, name: "曲", audio, ...extra })];

      const target = emptyTarget();
      const ok = await zipOf([liveJson, ledger(`assets/versions/${VERSION}/video.mp4`), project()]);
      expect((await importTo(target.app, { file: ok })).status).toBe(200);

      for (const entries of [
        [liveJson, ledger("../../../../../etc/passwd")],
        [liveJson, ledger("assets/audio.wav")],
        [liveJson, project({ audio: { ...audio, path: "../../../../etc/passwd" } })],
        // id がフォルダ名と違う曲・中身が null の曲
        [liveJson, project({ id: VERSION })],
        // 同じ曲が 2 回入ったセットリスト
        [["live.json", JSON.stringify({ ...live, setlist: ["a", "b"].map((id) => ({ id, songId: SONG, lyricVersionId: null, motionVersionId: null, lightingVersionId: null })) })], project()],
        [liveJson, [`songs/${SONG}/project.json`, "null"]],
        // 画像がライブのフォルダの外を指す・出力の設定がない
        [["live.json", JSON.stringify({ ...live, settings: { ...live.settings, images: { ...live.settings.images, endLyric: "../../../../etc/hosts" } } })]],
        [["live.json", JSON.stringify({ ...live, settings: { ...live.settings, outputs: undefined } })]],
      ] as [string, string][][]) {
        const other = emptyTarget();
        expect((await importTo(other.app, { file: await zipOf(entries) })).status).toBe(422);
        expect(readdirSync(path.join(other.workspace, "lives"))).toEqual([]);
      }
      // 検査した live.json と展開される live.json が別物にならないよう、同じ名前が 2 つある zip も取り込まない
      expect((await importTo(emptyTarget().app, { file: await zipOf([liveJson, liveJson]) })).status).toBe(422);
    });

    test("ライブのフォルダの外へ書こうとするファイル名の zip は、何も書かずに止める", async () => {
      const target = createApp({ workspace: path.join(dir, "ws-escape"), aiUrl: "http://127.0.0.1:1", frontendDist: path.join(dir, "no-dist") });
      const file = newZip();
      const zip = new yazl.ZipFile();
      zip.addBuffer(Buffer.from(JSON.stringify({ id: LIVE, name: "ライブ" })), "live.json");
      // yazl は ".." を含む名前を拒否するので、書き出したあとにファイル名を書き換える
      zip.addBuffer(Buffer.from("x"), "songs/aa/escape.txt");
      zip.end();
      await pipeline(zip.outputStream, createWriteStream(file));
      const bytes = readFileSync(file);
      const patched = Buffer.from(bytes.toString("latin1").replaceAll("songs/aa/escape.txt", "../../../escape.txt"), "latin1");
      writeFileSync(file, patched);

      expect((await importTo(target, { file })).status).toBeGreaterThanOrEqual(400);
      expect(existsSync(path.join(dir, "escape.txt"))).toBe(false);
      expect(readdirSync(path.join(dir, "ws-escape", "lives")).filter((n) => n.includes("importing"))).toEqual([]);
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

  test("拍の検出は、音源がなければ 409", async () => {
    const { json, createProject } = setup();
    const project = await createProject();
    expect((await json("POST", `${SONGS}/${project.id}/beats`, {})).status).toBe(409);
  });

  test("拍の検出は、範囲外の BPM を 422 にする。短すぎる音源は拍なしで返す", async () => {
    const { json, createProject, upload } = setup();
    const project = await createProject();
    await upload(project.id);
    for (const bpm of [0, 29, 301, "120"]) {
      expect((await json("POST", `${SONGS}/${project.id}/beats`, { bpm })).status).toBe(422);
    }
    // 1.5 秒の音は短すぎて拍を検出しない
    const res = await json("POST", `${SONGS}/${project.id}/beats`, { bpm: 128.5 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ beats: [], bpm: null });
  });

  describe("ai が起動しているとき", () => {
    let stub: Server;
    let received: unknown;
    let receivedUrl: string | undefined;
    let aiUrl: string;
    beforeAll(async () => {
      stub = createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => {
          received = chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString()) : null;
          receivedUrl = req.url;
          res.writeHead(req.url === "/jobs" || req.url === "/jobs/running" ? 200 : 409, { "Content-Type": "application/json" });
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

    test("実行中のジョブの問い合わせは、ジョブ id の問い合わせと取り違えずに ai へ中継する", async () => {
      const { app } = setup(aiUrl);
      expect((await app.request("/api/jobs/running")).status).toBe(200);
      expect(receivedUrl).toBe("/jobs/running");
    });
  });
});
