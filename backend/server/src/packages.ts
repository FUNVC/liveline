// ライブのエクスポートとインポート。セットリストで使う曲と素材を zip にして書き出し、別の workspace へ読み込む。
// zip の中身は workspace/lives/<ライブ id>/ の下と同じ構成（live.json、songs/、images/）で、パスはすべて zip のルートからの相対。

import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { text } from "node:stream/consumers";
import { resolveVersion, type Live } from "@liveline/shared";
import { Hono } from "hono";
import yauzl from "yauzl";
import yazl from "yazl";
import { BrokenFileError, HttpError } from "./errors.ts";
import { assertUniqueItems, readLedgerFile, readLiveFile, readProjectFile, UUID } from "./records.ts";
import type { Storage } from "./storage.ts";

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

const songIdOf = (rel: string) => /^songs\/([^/]+)\//.exec(rel)?.[1];

// itemIds を渡したときは、セットリストのその項目だけを入れたライブにする（順番は元のまま）。渡さなければ全曲
function onlyItems(live: Live, itemIds: unknown): Live {
  if (itemIds === undefined) return live;
  if (!Array.isArray(itemIds) || itemIds.length === 0 || !itemIds.every((id) => typeof id === "string")) {
    throw new HttpError(422, "itemIds は 1 つ以上のセットリストの項目 id にしてください");
  }
  const chosen = new Set<string>(itemIds);
  const setlist = live.setlist.filter((item) => chosen.has(item.id));
  if (setlist.length !== chosen.size) throw new HttpError(422, "セットリストにない曲が指定されています");
  return { ...live, setlist };
}

async function writeZip(storage: Storage, live: Live, zipFile: string) {
  const liveDir = storage.liveDir(live.id);
  const files: string[] = [];
  const records = new Map<string, Buffer>();
  for (const item of live.setlist) {
    const { songId } = item;
    const prefix = `songs/${songId}/`;
    const project = await storage.readProject(live.id, songId);
    files.push(`${prefix}project.json`);
    if (project.audio) files.push(`${prefix}${project.audio.path}`);
    const ledger = await storage.readVersions(live.id, songId);
    const selected = new Set<string>();
    for (const kind of ["lyric", "motion", "lighting"] as const) {
      const choice = item[`${kind}VersionId`];
      const version = resolveVersion(ledger, kind, choice);
      if (choice !== null && !version) throw new HttpError(409, `曲「${project.name}」の選択中の素材がありません`);
      if (version) selected.add(version.id);
    }
    const versions = ledger.filter((version) => selected.has(version.id));
    records.set(`${prefix}versions.json`, Buffer.from(JSON.stringify(versions, null, 2)));
    for (const version of versions) files.push(`${prefix}${version.file}`);
  }
  records.set("live.json", Buffer.from(JSON.stringify(live, null, 2)));
  for (const image of Object.values(live.settings.images)) {
    if (image) files.push(`images/${image}`);
  }
  const sizes = await Promise.all(files.map(async (rel) => (await stat(path.join(liveDir, rel))).size));
  const zip = new yazl.ZipFile();
  // ファイルの読み込みに失敗すると yazl は ZipFile 自身に error を出す。受けないとプロセスが落ちるので、出力を止めて pipeline を失敗させる
  zip.on("error", (e) => (zip.outputStream as Readable).destroy(e));
  // 動画・音源は圧縮済みで、圧縮しても小さくならない。数 GB を圧縮する時間をかけない
  for (const rel of files) zip.addFile(path.join(liveDir, rel), rel, { compress: false });
  for (const [rel, buffer] of records) zip.addBuffer(buffer, rel);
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
  return { songs: live.setlist.length, files: files.length + records.size, bytes: sizes.reduce((sum, size) => sum + size, 0) + [...records.values()].reduce((sum, buffer) => sum + buffer.length, 0) };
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

// 展開した中身を、ふだんの読み込みと同じ関数で確かめる。読み込みで通らないファイルがあれば取り込まない
async function assertReadable(staging: string, liveId: string, songIds: Iterable<string>) {
  try {
    // 大文字小文字を区別しない環境では、別名のエントリが live.json を上書きしうる。実際に展開された live.json で確かめる
    const live = await readLiveFile(path.join(staging, "live.json"), liveId);
    if (!live) throw new HttpError(422, BROKEN_ZIP);
    assertUniqueItems(live.setlist);
    for (const songId of songIds) {
      if (!UUID.test(songId)) throw new HttpError(422, BROKEN_ZIP);
      const songDir = path.join(staging, "songs", songId);
      await readProjectFile(path.join(songDir, "project.json"), songId);
      await readLedgerFile(path.join(songDir, "versions.json"));
    }
  } catch (e) {
    if (e instanceof BrokenFileError) throw new HttpError(422, `${BROKEN_ZIP}（${e.message}）`);
    throw e;
  }
}

export function packagesRoutes(storage: Storage) {
  const app = new Hono();

  app.post("/api/lives/:id/package", async (c) => {
    assertJson(c.req.header("content-type"));
    const live = await storage.readLive(c.req.param("id"));
    const body = await c.req.json().catch(() => null);
    assertZipPath(body?.file);
    const result = await storage.liveExclusive(live.id, async () => writeZip(storage, onlyItems(await storage.readLive(live.id), body.itemIds), body.file));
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
    return storage.liveExclusive(id, async () => {
      // live.json が壊れていてもフォルダがあればライブはあるとみなし、置き換えで直せるようにする
      const exists = await stat(dir).then(
        () => true,
        () => false,
      );
      if (exists && body.replaceLive !== true) return c.json({ detail: "同じライブがすでにあります", code: "live-exists", name }, 409);

      // 展開が途中で止まっても、いまのライブを壊さないよう、別の場所へ展開してから入れ替える
      const staging = `${dir}.importing-${randomUUID()}`;
      const old = `${staging}.old`;
      let movedOld = false;
      let result;
      try {
        const { songs, ...counts } = await extractZip(body.file, staging);
        await assertReadable(staging, id, songs);
        if (exists) {
          await rename(dir, old);
          movedOld = true;
        }
        await rename(staging, dir);
        result = { songs: songs.size, ...counts };
      } catch (e) {
        // 入れ替えの途中で失敗したら、元のライブを戻す。戻せなければ、ライブが一覧から消えるので、残っている場所を知らせる
        if (movedOld) {
          await rename(old, dir).catch((restoreError) => {
            console.error(restoreError);
            throw new HttpError(500, `取り込みに失敗し、元のライブも戻せませんでした。元のライブは ${old} に残っています`);
          });
        }
        await rm(staging, { recursive: true, force: true });
        throw e;
      }
      await rm(old, { recursive: true, force: true });
      return c.json({ liveId: id, name, ...result });
    });
  });

  return app;
}
