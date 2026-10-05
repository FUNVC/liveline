// プロジェクトの保存先とファイル操作。
//
// プロジェクトは workspace/projects/<id>/ 以下に置く。
//   project.json  自動保存の最新版
//   assets/audio.<拡張子>  コピーした音源（差し替えで置き換わる）
//   assets/versions/<バージョン id>/  素材バージョンの動画（追記だけ）
//   versions.json  素材バージョンの台帳（追記だけ）
// workspace/lives/<id>.json はライブ（セットリスト、曲ごとに選んだバージョン、切り替え設定）
// workspace/lives/<id>/images/ はライブの開始前・終了後の画像
// workspace/cache/<音源の sha256>/ は ai が使う、歌声の確認の中間結果

import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { createReadStream } from "node:fs";
import { copyFile, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { AssetVersion, AudioInfo, Live, LiveSummary, ProjectCore, ProjectSummary } from "@textalive/shared";
import { HttpError } from "./errors.ts";

const execFileAsync = promisify(execFile);

export const SCHEMA_VERSION = 4;

// server が中身を解釈しないフィールドは、そのまま通す
export type ProjectData = ProjectCore & Record<string, unknown>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256 = /^[0-9a-f]{64}$/;

// v1 の groundTruth（評価用の手打ち）は、v2 では taps になる。v1 の歌詞はすべて TextAlive からの取り込み。
// AI 補正の結果（v2 の timings.candidate と v3 の ai）は、v4 で廃止した
function migrate(data: Record<string, any>): ProjectData {
  if ((data.schemaVersion ?? 1) < 2) {
    if ("groundTruth" in data) {
      data.taps = data.groundTruth;
      delete data.groundTruth;
    }
    if ("lyrics" in data) data.lyricsSource = "textalive";
    data.schemaVersion = 2;
  }
  if (data.schemaVersion < 4) {
    if (data.timings) delete data.timings.candidate;
    delete data.ai;
    data.schemaVersion = 4;
  }
  return data as ProjectData;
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
  const projectsDir = path.join(workspace, "projects");

  // パス区切りを含む id でワークスペース外を触らせないため、uuid の形式だけ通す
  function projectDir(projectId: string): string {
    if (!UUID.test(projectId)) throw new HttpError(404);
    return path.join(projectsDir, projectId);
  }

  async function readProject(projectId: string): Promise<ProjectData> {
    const file = path.join(projectDir(projectId), "project.json");
    let text: string;
    try {
      text = await readFile(file, "utf-8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") throw new HttpError(404);
      throw e;
    }
    return migrate(JSON.parse(text));
  }

  // 書き込み途中の失敗でプロジェクトファイルが壊れないよう、一時ファイル経由で置き換える
  async function writeProject(projectId: string, data: ProjectData): Promise<void> {
    const dir = projectDir(projectId);
    await mkdir(dir, { recursive: true });
    const tmp = path.join(dir, "project.json.tmp");
    await writeFile(tmp, JSON.stringify(data, null, 2), "utf-8");
    await rename(tmp, path.join(dir, "project.json"));
  }

  async function createProject(name: string): Promise<ProjectData> {
    const id = randomUUID();
    const data = {
      schemaVersion: SCHEMA_VERSION,
      id,
      name,
      audio: null,
      alignment: { offsetMs: 0, scale: 1 },
    };
    await writeProject(id, data);
    return data;
  }

  async function listProjects(): Promise<ProjectSummary[]> {
    let ids: string[];
    try {
      ids = await readdir(projectsDir);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
    const summaries: ProjectSummary[] = [];
    for (const id of ids) {
      try {
        const { name } = await readProject(id);
        summaries.push({ id, name });
      } catch (e) {
        // project.json のないディレクトリは一覧に出さない
        if (!(e instanceof HttpError)) throw e;
      }
    }
    return summaries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }

  // 音源を assets/ にコピーし、相対パス・元ファイル名・長さ・ハッシュを project.json に記録する
  async function registerAudio(projectId: string, source: string, originalName: string): Promise<ProjectData> {
    const project = await readProject(projectId);
    const assets = path.join(projectDir(projectId), "assets");
    await mkdir(assets, { recursive: true });
    // 差し替え時に古い音源が残らないようにする。素材バージョンは消さない
    for (const name of await readdir(assets)) {
      if (name.startsWith("audio.")) await rm(path.join(assets, name));
    }

    // 元のファイル名は表示用にだけ保存し、コピー先は固定の名前にする（不正な名前の影響を避けるため）
    const name = `audio${path.extname(originalName).toLowerCase()}`;
    const dest = path.join(assets, name);
    await copyFile(source, dest);

    const audio: AudioInfo = {
      path: `assets/${name}`,
      originalName,
      durationMs: await probeDurationMs(dest),
      sha256: await sha256Of(dest),
    };
    project.audio = audio;
    await writeProject(projectId, project);
    return project;
  }

  // 書き出しの作業場所。signature は画面側が描画内容から作る SHA-256 で、同じ内容なら同じ場所を使って続きから再開する
  function exportDir(projectId: string, signature: string): string {
    if (!SHA256.test(signature)) throw new HttpError(404);
    return path.join(projectDir(projectId), "exports", signature);
  }

  // 台帳とライブの読み書きは、読んでから書くまでの間に別の書き込みが入って更新が消えないよう、順番に行う
  let queue: Promise<unknown> = Promise.resolve();
  function serialized<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task);
    queue = run.catch(() => {});
    return run;
  }

  async function readJson<T>(file: string, fallback: T): Promise<T> {
    try {
      return JSON.parse(await readFile(file, "utf-8"));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return fallback;
      throw e;
    }
  }

  async function writeJson(file: string, data: unknown): Promise<void> {
    await mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    await writeFile(tmp, JSON.stringify(data, null, 2), "utf-8");
    await rename(tmp, file);
  }

  async function readVersions(songId: string): Promise<AssetVersion[]> {
    return readJson(path.join(projectDir(songId), "versions.json"), []);
  }

  // 台帳に追記する。make が created: false を返したら追記しない（すでにあるバージョンを返す場合）
  function addVersion(
    songId: string,
    make: (existing: AssetVersion[]) => Promise<{ version: AssetVersion; created: boolean }>,
  ): Promise<{ version: AssetVersion; created: boolean }> {
    return serialized(async () => {
      const file = path.join(projectDir(songId), "versions.json");
      const existing = await readJson<AssetVersion[]>(file, []);
      const result = await make(existing);
      if (result.created) await writeJson(file, [...existing, result.version]);
      return result;
    });
  }

  function versionDir(songId: string, versionId: string): string {
    if (!UUID.test(versionId)) throw new HttpError(404);
    return path.join(projectDir(songId), "assets", "versions", versionId);
  }

  function liveFile(liveId: string): string {
    if (!UUID.test(liveId)) throw new HttpError(404);
    return path.join(workspace, "lives", `${liveId}.json`);
  }

  function liveImagesDir(liveId: string): string {
    return path.join(path.dirname(liveFile(liveId)), liveId, "images");
  }

  async function readLive(liveId: string): Promise<Live> {
    const live = await readJson<Live | null>(liveFile(liveId), null);
    if (!live) throw new HttpError(404);
    return live;
  }

  function writeLive(live: Live): Promise<void> {
    return serialized(() => writeJson(liveFile(live.id), live));
  }

  // 読んでから書くまでの間に別の更新が入らないようにする（セットリストの保存と画像の登録が重なりうる）
  function updateLive(liveId: string, update: (live: Live) => Live | Promise<Live>): Promise<Live> {
    return serialized(async () => {
      const live = await update(await readLive(liveId));
      await writeJson(liveFile(liveId), live);
      return live;
    });
  }

  async function listLives(): Promise<LiveSummary[]> {
    let names: string[];
    try {
      names = await readdir(path.join(workspace, "lives"));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
    const lives = await Promise.all(
      names.filter((n) => n.endsWith(".json")).map((n) => readLive(n.slice(0, -".json".length))),
    );
    return lives.map(({ id, name }) => ({ id, name })).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }

  return {
    projectDir,
    readProject,
    writeProject,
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
  };
}
