// ライブと曲の保存先とファイル操作。曲はライブごとに作って使うので、ライブの中に置く。
//
// workspace/lives/<ライブ id>/ 以下に置く。
//   live.json  ライブ（セットリスト、曲ごとに選んだバージョン、切り替えと出力の設定）
//   images/  開始前・終了後の画像
//   songs/<曲 id>/project.json  曲の自動保存の最新版
//   songs/<曲 id>/assets/audio.<拡張子>  コピーした音源（差し替えで置き換わる）
//   songs/<曲 id>/assets/versions/<バージョン id>/  素材バージョンのファイル（追記だけ）
//   songs/<曲 id>/versions.json  素材バージョンの台帳（追記だけ）
// workspace/cache/<音源の sha256>/ は ai が使う、歌声の確認の中間結果

import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { createReadStream } from "node:fs";
import { copyFile, mkdir, open, readdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { AssetVersion, Live, LiveSummary, ProjectSummary, UnreadableSummary } from "@liveline/shared";
import { HttpError } from "./errors.ts";
import { AUDIO_PATH, readLedgerFile, readLiveFile, readProjectFile, SCHEMA_VERSION, SHA256, UUID, type ProjectData } from "./records.ts";

const execFileAsync = promisify(execFile);

// 名前の順。読めない 1 件は、名前のある項目のあとに id の順で並べる
function sortSummaries<S extends { id: string; name: string } | UnreadableSummary>(items: S[]): S[] {
  const key = (s: S) => ("name" in s ? `0${s.name}` : `1${s.id}`);
  return items.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

async function sha256Of(file: string): Promise<string> {
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  return digest.digest("hex");
}

export async function probeDurationMs(file: string): Promise<number> {
  const { stdout } = await execFileAsync("ffprobe", [
    "-v", "error",
    "-show_entries", "format=duration",
    "-of", "default=noprint_wrappers=1:nokey=1",
    file,
  ]);
  return Math.round(Number(stdout.trim()) * 1000);
}

// 最初の音声ストリームのコーデック名。読めなければ null
async function probeAudioCodec(file: string): Promise<string | null> {
  const { stdout } = await execFileAsync("ffprobe", [
    "-v", "error",
    "-select_streams", "a:0",
    "-show_entries", "stream=codec_name",
    "-of", "default=noprint_wrappers=1:nokey=1",
    file,
  ]).catch(() => ({ stdout: "" }));
  return stdout.trim() || null;
}

export type VideoInfo = { width: number; height: number; fps: number; durationMs: number };

// 動画の最初の映像ストリームの寸法とフレームレート。動画として読めなければ null
export async function probeVideo(file: string): Promise<VideoInfo | null> {
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync("ffprobe", [
      "-v", "error",
      "-protocol_whitelist", "file",
      "-select_streams", "v:0",
      "-show_entries", "stream=width,height,r_frame_rate:format=duration",
      "-of", "json",
      file,
    ]));
  } catch {
    return null;
  }
  const { streams, format } = JSON.parse(stdout);
  const stream = streams?.[0];
  if (!stream || !format?.duration) return null;
  // r_frame_rate は "30000/1001" の形
  const [num, den] = String(stream.r_frame_rate).split("/").map(Number);
  const fps = num / (den || 1);
  if (!(fps > 0)) return null;
  return {
    width: stream.width,
    height: stream.height,
    fps: Math.round(fps * 1000) / 1000,
    durationMs: Math.round(Number(format.duration) * 1000),
  };
}

export type Storage = ReturnType<typeof createStorage>;

export function createStorage(workspace: string) {
  // パス区切りを含む id でワークスペース外を触らせないため、uuid の形式だけ通す
  function liveDir(liveId: string): string {
    if (!UUID.test(liveId)) throw new HttpError(404);
    return path.join(workspace, "lives", liveId);
  }

  function songDir(liveId: string, songId: string): string {
    if (!UUID.test(songId)) throw new HttpError(404);
    return path.join(liveDir(liveId), "songs", songId);
  }

  async function readProject(liveId: string, songId: string): Promise<ProjectData> {
    const project = await readProjectFile(path.join(songDir(liveId, songId), "project.json"), songId);
    if (!project) throw new HttpError(404);
    return project;
  }

  // 書き込み途中の失敗でプロジェクトファイルが壊れないよう、一時ファイル経由で置き換える
  // 保存先は中身の id ではなく引数で決める
  async function writeProject(liveId: string, songId: string, data: ProjectData): Promise<void> {
    await writeJson(path.join(songDir(liveId, songId), "project.json"), data);
  }

  async function createProject(liveId: string, name: string): Promise<ProjectData> {
    await readLive(liveId);
    const id = randomUUID();
    const data = {
      schemaVersion: SCHEMA_VERSION,
      id,
      name,
      audio: null,
      alignment: { offsetMs: 0, scale: 1 },
    };
    await guarded(liveId, `project:${id}`, () => writeProject(liveId, id, data));
    return data;
  }

  async function listProjects(liveId: string): Promise<ProjectSummary[]> {
    await readLive(liveId);
    let ids: string[];
    try {
      ids = await readdir(path.join(liveDir(liveId), "songs"));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
    const summaries: ProjectSummary[] = [];
    for (const id of ids) {
      try {
        const { name } = await readProject(liveId, id);
        summaries.push({ id, name });
      } catch (e) {
        // project.json のないディレクトリは一覧に出さない。読めない曲は、1 曲のために一覧全体を失敗させず、読めないことを返す
        if (e instanceof HttpError && e.status === 404) continue;
        summaries.push({ id, error: (e as Error).message });
      }
    }
    return sortSummaries(summaries);
  }

  // 音源を assets/ にコピーし、相対パス・元ファイル名・長さ・ハッシュを project.json に記録する。
  // 同じ曲への登録や保存と重なると、ハッシュと実際のファイルが食い違うので、全体を曲の排他の中で行う。
  // 読み込めない音源や途中の失敗で、いま使っている音源を消さないよう、新しい音源を置いて project.json を更新してから古い音源を消す
  async function registerAudio(liveId: string, songId: string, source: string, originalName: string): Promise<ProjectData> {
    const ext = path.extname(originalName).toLowerCase();
    // コピー先の名前に使うので、取り込みと同じ形の名前になる拡張子だけ通す
    if (!AUDIO_PATH.test(`assets/audio${ext}`)) throw new HttpError(422, "音源の拡張子が不正です");
    return guarded(liveId, `project:${songId}`, async () => {
      const project = await readProject(liveId, songId);
      const assets = path.join(songDir(liveId, songId), "assets");
      await mkdir(assets, { recursive: true });
      const work = randomUUID();
      const incoming = path.join(assets, `incoming-${work}${ext}`);
      const converted = path.join(assets, `converted-${work}.m4a`);
      try {
        await copyFile(source, incoming);
        const durationMs = await probeDurationMs(incoming).catch(() => NaN);
        if (!(durationMs > 0)) throw new HttpError(422, "音源として読み込めません");
        // ブラウザ（Chromium）は Apple Lossless をデコードできず、波形と再生に使えないので、高いビットレートの AAC にして保存する
        const isAlac = (await probeAudioCodec(incoming)) === "alac";
        if (isAlac) {
          await execFileAsync("ffmpeg", ["-y", "-v", "error", "-protocol_whitelist", "file", "-i", incoming, "-vn", "-c:a", "aac", "-b:a", "256k", converted]);
        }
        const stored = isAlac ? converted : incoming;
        // 元のファイル名は表示用にだけ保存し、コピー先は固定の名前にする（不正な名前の影響を避けるため）
        const name = `audio${isAlac ? ".m4a" : ext}`;
        const next = { ...project, audio: { path: `assets/${name}`, originalName, durationMs, sha256: await sha256Of(stored) } };
        await rename(stored, path.join(assets, name));
        await writeProject(liveId, songId, next);
        // 差し替え時に古い音源が残らないようにする。素材バージョンは消さない
        for (const old of await readdir(assets)) {
          if (old.startsWith("audio.") && old !== name) await rm(path.join(assets, old));
        }
        return next;
      } finally {
        await Promise.all([incoming, converted].map((f) => rm(f, { force: true })));
      }
    });
  }

  // 書き出しの作業場所。signature は画面側が描画内容から作る SHA-256 で、同じ内容なら同じ場所を使って続きから再開する
  function exportDir(liveId: string, songId: string, signature: string): string {
    if (!SHA256.test(signature)) throw new HttpError(404);
    return path.join(songDir(liveId, songId), "exports", signature);
  }

  // 台帳・ライブ・プロジェクトの読み書きは、読んでから書くまでの間に別の書き込みが入って更新が消えないよう、同じ対象ごとに順番に行う。
  // 対象が違えば待たせない（数 GB のコピーが、ほかの曲やライブの保存を止めないため）
  const queues = new Map<string, Promise<unknown>>();
  function serialized<T>(key: string, task: () => Promise<T>): Promise<T> {
    const run = (queues.get(key) ?? Promise.resolve()).then(task);
    const tail = run.catch(() => {});
    queues.set(key, tail);
    void tail.then(() => {
      if (queues.get(key) === tail) queues.delete(key);
    });
    return run;
  }

  // ライブ単位の排他。ふだんの書き込み（曲の保存・音源や画像の登録など）は同時に進めてよいが、
  // エクスポートと取り込みはライブのフォルダ全体を読む・入れ替えるので、その間はそのライブへの書き込みを止める。
  // 書き込みの中から別の書き込みを呼ぶと、排他が待っている間に止まったままになるので、入れ子にしない
  const writing = new Map<string, Set<Promise<unknown>>>();
  const locked = new Map<string, Promise<unknown>>();

  async function liveWrite<T>(liveId: string, task: () => Promise<T>): Promise<T> {
    while (locked.has(liveId)) await locked.get(liveId)!.catch(() => {});
    const run = task();
    const running = writing.get(liveId) ?? new Set();
    writing.set(liveId, running);
    running.add(run);
    try {
      return await run;
    } finally {
      running.delete(run);
      if (running.size === 0) writing.delete(liveId);
    }
  }

  async function liveExclusive<T>(liveId: string, task: () => Promise<T>): Promise<T> {
    while (locked.has(liveId)) await locked.get(liveId)!.catch(() => {});
    const run = (async () => {
      await Promise.allSettled(writing.get(liveId) ?? []);
      return task();
    })();
    locked.set(liveId, run);
    try {
      return await run;
    } finally {
      locked.delete(liveId);
    }
  }

  // 同じ対象への読み書きを順番に行い、ライブのエクスポート・取り込みとは重ねない
  const guarded = <T>(liveId: string, key: string, task: () => Promise<T>) => liveWrite(liveId, () => serialized(key, task));

  // 読んでから書くまでの間に別の保存（自動保存と音源の登録など）が入って、更新が消えないようにする
  function updateProject(liveId: string, songId: string, update: (project: ProjectData) => ProjectData): Promise<ProjectData> {
    return guarded(liveId, `project:${songId}`, async () => {
      const next = update(await readProject(liveId, songId));
      await writeProject(liveId, songId, next);
      return next;
    });
  }

  // 電源が落ちても空や書きかけのファイルが残らないよう、ディスクに書き終えてから置き換える
  async function writeJson(file: string, data: unknown): Promise<void> {
    await mkdir(path.dirname(file), { recursive: true });
    // 同じファイルへの書き込みが重なっても、一時ファイルが混ざらないよう名前を分ける
    const tmp = `${file}.${randomUUID()}.tmp`;
    const handle = await open(tmp, "w");
    try {
      await handle.writeFile(JSON.stringify(data, null, 2), "utf-8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tmp, file);
  }

  const readLedger = async (file: string) => (await readLedgerFile(file)) ?? [];

  const readVersions = (liveId: string, songId: string) => readLedger(path.join(songDir(liveId, songId), "versions.json"));

  // 台帳に追記する。make が created: false を返したら追記しない（すでにあるバージョンを返す場合）
  function addVersion(
    liveId: string,
    songId: string,
    make: (existing: AssetVersion[]) => Promise<{ version: AssetVersion; created: boolean }>,
  ): Promise<{ version: AssetVersion; created: boolean }> {
    return guarded(liveId, `versions:${songId}`, async () => {
      const file = path.join(songDir(liveId, songId), "versions.json");
      const existing = await readLedger(file);
      const result = await make(existing);
      if (result.created) await writeJson(file, [...existing, result.version]);
      return result;
    });
  }

  function versionDir(liveId: string, songId: string, versionId: string): string {
    if (!UUID.test(versionId)) throw new HttpError(404);
    return path.join(songDir(liveId, songId), "assets", "versions", versionId);
  }

  const liveFile = (liveId: string) => path.join(liveDir(liveId), "live.json");

  const liveImagesDir = (liveId: string) => path.join(liveDir(liveId), "images");

  async function readLive(liveId: string): Promise<Live> {
    const live = await readLiveFile(liveFile(liveId), liveId);
    if (!live) throw new HttpError(404);
    return live;
  }

  function writeLive(live: Live): Promise<void> {
    return guarded(live.id, `live:${live.id}`, () => writeJson(liveFile(live.id), live));
  }

  // 読んでから書くまでの間に別の更新が入らないようにする（セットリストの保存と画像の登録が重なりうる）
  function updateLive(liveId: string, update: (live: Live) => Live | Promise<Live>): Promise<Live> {
    return guarded(liveId, `live:${liveId}`, async () => {
      const live = await update(await readLive(liveId));
      await writeJson(liveFile(liveId), live);
      return live;
    });
  }

  async function listLives(): Promise<LiveSummary[]> {
    let ids: string[];
    try {
      ids = await readdir(path.join(workspace, "lives"));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
    // live.json のないディレクトリは一覧に出さない。読めないライブは、読めないことを返す
    const lives = await Promise.all(
      ids
        .filter((id) => UUID.test(id))
        .map((id): Promise<LiveSummary | null> =>
          readLive(id).then(
            ({ name }) => ({ id, name }),
            (e) => (e instanceof HttpError && e.status === 404 ? null : { id, error: (e as Error).message }),
          ),
        ),
    );
    return sortSummaries(lives.filter((l) => l !== null));
  }

  return {
    workspace,
    liveDir,
    songDir,
    readProject,
    updateProject,
    createProject,
    listProjects,
    registerAudio,
    exportDir,
    readVersions,
    addVersion,
    versionDir,
    liveImagesDir,
    readLive,
    writeLive,
    updateLive,
    listLives,
    liveWrite,
    liveExclusive,
    guarded,
  };
}
