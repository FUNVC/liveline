// ライブのエクスポートとインポート。ライブのフォルダ（全曲の制作データ・過去のバージョンを含む）をまるごと zip にして書き出し、別の workspace へ読み込む。
// zip の中身は workspace/lives/<ライブ id>/ の下と同じ構成（live.json、songs/、images/）で、パスはすべて zip のルートからの相対。

import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { text } from "node:stream/consumers";
import { Hono } from "hono";
import yauzl from "yauzl";
import yazl from "yazl";
import { HttpError } from "./errors.ts";
import { SHA256, type ProjectData } from "./records.ts";
import type { Storage } from "./storage.ts";
import type { AssetVersion } from "@liveline/shared";

const BROKEN_ZIP = "エクスポートしたライブの zip ではありません";

const inside = (base: string, file: string) => file.startsWith(base + path.sep);

// zip 内のファイル名が書いた相対パスで、base の外へ書かせない
function within(base: string, rel: string): string {
  const file = path.resolve(base, rel);
  if (!inside(base, file)) throw new HttpError(422, "zip のファイルパスが不正です");
  return file;
}

function assertZipPath(file: unknown): asserts file is string {
  if (typeof file !== "string" || file === "") throw new HttpError(422, "file が必要です");
  if (!path.isAbsolute(file)) throw new HttpError(422, "file は絶対パスで指定してください");
  if (path.extname(file).toLowerCase() !== ".zip") throw new HttpError(422, "file は .zip にしてください");
}

// 任意の場所へ書き込む API なので、他サイトのページからのフォーム送信（単純リクエスト）を通さない。
// application/json は CORS のプリフライトが要るため、このサーバーは CORS を許可しない限り他のオリジンから呼ばれない
function assertJson(contentType: string | undefined) {
  if (!contentType?.startsWith("application/json")) throw new HttpError(415, "Content-Type は application/json にしてください");
}

// 書き出しの作業ファイル（songs/<曲 id>/exports/）は、再生にも編集の続きにも要らないので入れない
const isWorkFile = (rel: string) => /^songs\/[^/]+\/exports\//.test(rel);

async function listFiles(dir: string, rel = ""): Promise<{ rel: string; size: number }[]> {
  const files: { rel: string; size: number }[] = [];
  for (const entry of await readdir(path.join(dir, rel), { withFileTypes: true })) {
    const child = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...(await listFiles(dir, child)));
    else if (entry.isFile() && !isWorkFile(child)) files.push({ rel: child, size: (await stat(path.join(dir, child))).size });
  }
  return files;
}

const songIdOf = (rel: string) => /^songs\/([^/]+)\//.exec(rel)?.[1];

async function writeZip(liveDir: string, zipFile: string) {
  const files = await listFiles(liveDir);
  const zip = new yazl.ZipFile();
  // ファイルの読み込みに失敗すると yazl は ZipFile 自身に error を出す。受けないとプロセスが落ちるので、出力を止めて pipeline を失敗させる
  zip.on("error", (e) => (zip.outputStream as Readable).destroy(e));
  // 動画・音源は圧縮済みで、圧縮しても小さくならない。数 GB を圧縮する時間をかけない
  for (const { rel } of files) zip.addFile(path.join(liveDir, rel), rel, { compress: false });
  zip.end();
  // 書き途中の zip を残さないよう、書き終えてから名前を付ける。同じ保存先へのエクスポートが重なっても混ざらないよう、毎回名前を変える
  const tmp = `${zipFile}.${randomUUID()}.tmp`;
  try {
    await pipeline(zip.outputStream, createWriteStream(tmp));
    await rename(tmp, zipFile);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
  return { songs: new Set(files.map((f) => songIdOf(f.rel)).filter(Boolean)).size, files: files.length, bytes: files.reduce((sum, f) => sum + f.size, 0) };
}

async function openZip(file: string) {
  try {
    return await yauzl.openPromise(file, { lazyEntries: true });
  } catch {
    throw new HttpError(422, "zip として読めません");
  }
}

// 型定義（@types/yauzl）に eachEntry がないので、ここで型を足す
const entriesOf = (zip: yauzl.ZipFile) => (zip as unknown as { eachEntry(): AsyncIterable<yauzl.Entry> }).eachEntry();

// ライブのフォルダは、live.json の id で決まる
async function readLiveJson(file: string): Promise<{ id: string; name: string }> {
  const zip = await openZip(file);
  for await (const entry of entriesOf(zip)) {
    if (entry.fileName !== "live.json") continue;
    const live = JSON.parse(await text(await zip.openReadStreamPromise(entry))) as { id?: unknown; name?: unknown };
    if (typeof live.id !== "string" || typeof live.name !== "string") break;
    return { id: live.id, name: live.name };
  }
  throw new HttpError(422, BROKEN_ZIP);
}

async function extractZip(file: string, dest: string) {
  const zip = await openZip(file);
  const songs = new Set<string>();
  const names = new Set<string>();
  let files = 0;
  let bytes = 0;
  for await (const entry of entriesOf(zip)) {
    if (entry.fileName.endsWith("/")) continue;
    // 同じ名前が 2 つあると、検査した live.json と展開される live.json が別物になりうる
    if (names.has(entry.fileName)) throw new HttpError(422, BROKEN_ZIP);
    names.add(entry.fileName);
    const to = within(dest, entry.fileName);
    await mkdir(path.dirname(to), { recursive: true });
    await pipeline(await zip.openReadStreamPromise(entry), createWriteStream(to));
    const song = songIdOf(entry.fileName);
    if (song) songs.add(song);
    files++;
    bytes += entry.uncompressedSize;
  }
  return { songs, files, bytes };
}

const AUDIO_PATH = /^assets\/audio\.[A-Za-z0-9]+$/;

// 展開した曲の project.json と versions.json が書いたパスは、そのまま配信やファイル読み込みに使われる。
// zip の中身は信用できないので、曲のフォルダの決まった場所の外を指していれば取り込まない
async function assertSongPaths(storage: Storage, staging: string, liveId: string, songId: string) {
  const read = async <T>(name: string, fallback: T): Promise<T> => {
    try {
      return JSON.parse(await readFile(path.join(staging, "songs", songId, name), "utf-8"));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return fallback;
      throw new HttpError(422, BROKEN_ZIP);
    }
  };
  const project = await read<ProjectData | null>("project.json", null);
  if (project?.audio && (!AUDIO_PATH.test(project.audio.path) || !SHA256.test(project.audio.sha256))) throw new HttpError(422, BROKEN_ZIP);
  const ledger = await read<AssetVersion[]>("versions.json", []);
  const songDir = storage.songDir(liveId, songId);
  for (const version of ledger) {
    const from = path.resolve(songDir, String(version.file));
    if (!inside(storage.versionDir(liveId, songId, version.id), from)) throw new HttpError(422, BROKEN_ZIP);
  }
}

export function packagesRoutes(storage: Storage) {
  const app = new Hono();

  app.post("/api/lives/:id/package", async (c) => {
    assertJson(c.req.header("content-type"));
    const live = await storage.readLive(c.req.param("id"));
    const body = await c.req.json().catch(() => null);
    assertZipPath(body?.file);
    const result = await storage.liveExclusive(live.id, () => writeZip(storage.liveDir(live.id), body.file));
    return c.json({ file: body.file, ...result });
  });

  // エクスポートしたライブを、この workspace へ取り込む。同じライブがあれば、置き換えを指定されたときだけフォルダごと入れ替える
  app.post("/api/packages/import", async (c) => {
    assertJson(c.req.header("content-type"));
    const body = await c.req.json().catch(() => null);
    assertZipPath(body?.file);

    const { id, name } = await readLiveJson(body.file);
    let dir: string;
    try {
      dir = storage.liveDir(id);
    } catch {
      throw new HttpError(422, BROKEN_ZIP);
    }
    const exists = await storage.readLive(id).then(
      () => true,
      () => false,
    );
    if (exists && body.replaceLive !== true) return c.json({ detail: "同じライブがすでにあります", code: "live-exists", name }, 409);

    // 展開が途中で止まっても、いまのライブを壊さないよう、別の場所へ展開してから入れ替える
    const staging = `${dir}.importing-${randomUUID()}`;
    const old = `${staging}.old`;
    let movedOld = false;
    try {
      const { songs, ...result } = await extractZip(body.file, staging);
      // 大文字小文字を区別しない環境では、別名のエントリが live.json を上書きしうる。実際に展開された live.json で確かめる
      const extracted = JSON.parse(await readFile(path.join(staging, "live.json"), "utf-8")) as { id?: unknown };
      if (extracted.id !== id) throw new HttpError(422, BROKEN_ZIP);
      for (const songId of songs) await assertSongPaths(storage, staging, id, songId);
      if (exists) {
        await rename(dir, old);
        movedOld = true;
      }
      await rename(staging, dir);
      await rm(old, { recursive: true, force: true });
      return c.json({ liveId: id, name, songs: songs.size, ...result });
    } catch (e) {
      // 入れ替えの途中で失敗したら、元のライブを戻す
      if (movedOld) await rename(old, dir).catch(() => {});
      await rm(staging, { recursive: true, force: true });
      throw e;
    }
  });

  return app;
}
