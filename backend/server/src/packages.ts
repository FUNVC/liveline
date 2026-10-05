// ライブのエクスポートとインポート。ライブで選んだ素材だけを、workspace と同じ構成のフォルダへ書き出し、別の workspace へ読み込む。
// 書き出しも読み込みも「元の Storage から、先の Storage へ、再生に要るものをコピーする」処理なので、plan と commit を共有する。

import { copyFile, mkdir, readdir, realpath, rm, stat } from "node:fs/promises";
import path from "node:path";
import { LATEST_VERSION, resolveVersion, type AssetVersion, type Live } from "@textalive/shared";
import { Hono } from "hono";
import { HttpError } from "./errors.ts";
import { SCHEMA_VERSION, SHA256, createStorage, type ProjectData, type Storage } from "./storage.ts";

type Problem = { songName: string; asset: string; reason: string };

type Copy = { from: string; to: string };

type Song = { project: ProjectData; ledger: AssetVersion[]; versionIds: Set<string>; audio: Copy | null };

const isFile = async (file: string) => (await stat(file).catch(() => null))?.isFile() ?? false;

const inside = (base: string, file: string) => file.startsWith(base + path.sep);

// エクスポートしたフォルダ内の JSON が書いた相対パスで、base の外を触らせない
function within(base: string, rel: string): string {
  const file = path.resolve(base, rel);
  if (!inside(base, file)) throw new HttpError(422, "エクスポートしたフォルダのファイルパスが不正です");
  return file;
}

// コピー元として読めるファイルか。root は読み込み元の workspace（エクスポートしたフォルダ）のルート。
// フォルダごとシンボリックリンクで外を指していても、実体が root の外なら読まない
async function readable(root: string, file: string): Promise<boolean> {
  if (!(await isFile(file))) return false;
  return inside(await realpath(root), await realpath(file));
}

// 台帳・曲・ライブの JSON も、実体が root の外のファイルなら読まない（なければ何もしない）
async function assertTrusted(root: string, file: string) {
  if ((await stat(file).catch(() => null)) && !(await readable(root, file))) throw new HttpError(422, "エクスポートしたフォルダのファイルパスが不正です");
}

const AUDIO_PATH = /^assets\/audio\.[A-Za-z0-9]+$/;
// 画像のファイル名は、ディレクトリを含まない 1 つの名前だけ
const isPlainName = (name: string) => name !== "" && path.basename(name) === name;

function assertAbsolute(dir: unknown): asserts dir is string {
  if (typeof dir !== "string" || dir === "") throw new HttpError(422, "dir が必要です");
  if (!path.isAbsolute(dir)) throw new HttpError(422, "dir は絶対パスで指定してください");
}

// 出力先は、存在しないか空のフォルダだけ使う（既存のファイルを上書きしないため）
async function assertEmptyDir(dir: string) {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
    throw new HttpError(409, "出力先をフォルダとして読めません");
  }
  if (names.length > 0) throw new HttpError(409, "出力先が空のフォルダではありません");
}

// 任意の場所へ書き込む API なので、他サイトのページからのフォーム送信（単純リクエスト）を通さない。
// application/json は CORS のプリフライトが要るため、このサーバーは CORS を許可しない限り他のオリジンから呼ばれない
function assertJson(contentType: string | undefined) {
  if (!contentType?.startsWith("application/json")) throw new HttpError(415, "Content-Type は application/json にしてください");
}

// 再生に必要なファイルのコピー計画を作る。必須素材の不足は problems に集める
async function plan(src: Storage, dst: Storage, live: Live) {
  const problems: Problem[] = [];
  const copies: Copy[] = [];
  // 曲ごとに、先へ入れる台帳（選ばれたバージョンだけ）を作る
  const songs = new Map<string, Song>();
  if (live.setlist.length === 0) problems.push({ songName: "セットリスト", asset: "曲", reason: "曲がありません" });

  for (const item of live.setlist) {
    const srcDir = src.songDir(live.id, item.songId);
    let song = songs.get(item.songId);
    const first = !song;
    if (!song) {
      await assertTrusted(src.workspace, path.join(srcDir, "project.json"));
      await assertTrusted(src.workspace, path.join(srcDir, "versions.json"));
      song = { project: await src.readProject(live.id, item.songId), ledger: await src.readVersions(live.id, item.songId), versionIds: new Set(), audio: null };
      songs.set(item.songId, song);
    }
    const { project } = song;
    const problem = (asset: string, reason: string) => problems.push({ songName: project.name, asset, reason });
    const dstDir = dst.songDir(live.id, item.songId);

    if (first) {
      if (!project.audio) problem("音源", "音源がありません");
      else if (!AUDIO_PATH.test(project.audio.path) || !SHA256.test(project.audio.sha256)) problem("音源", "音源の情報が不正です");
      else {
        const from = within(srcDir, project.audio.path);
        if (!(await readable(src.workspace, from))) problem("音源", "ファイルが見つかりません");
        else song.audio = { from, to: within(dstDir, project.audio.path) };
      }
    }

    for (const [kind, asset, versionId, required] of [
      ["lyric", "リリック映像", item.lyricVersionId, true],
      ["motion", "モーション映像", item.motionVersionId, true],
      // 照明は必須ではない。選ばれていなければ入れない。「最新」は、書き出す時点の最新を入れる
      ["lighting", "照明の演出データ", item.lightingVersionId, false],
    ] as const) {
      if (!versionId) {
        if (required) problem(asset, "バージョンが選ばれていません");
        continue;
      }
      const version = resolveVersion(song.ledger, kind, versionId);
      if (!version) {
        // 最新は、バージョンが 1 つもないときだけ見つからない
        if (required || versionId !== LATEST_VERSION) problem(asset, versionId === LATEST_VERSION ? "バージョンがありません" : "選ばれたバージョンが見つかりません");
        continue;
      }
      if (song.versionIds.has(version.id)) continue;
      song.versionIds.add(version.id);
      // 動画は、そのバージョンのフォルダ（assets/versions/<id>/）の中だけ。id は uuid の形式だけ通る。
      // 先にある曲の台帳へ追記するので、project.json や音源など別のファイルを指させない
      const from = within(srcDir, version.file);
      if (!inside(src.versionDir(live.id, item.songId, version.id), from)) throw new HttpError(422, "エクスポートしたフォルダのファイルパスが不正です");
      if (!(await readable(src.workspace, from))) problem(asset, "ファイルが見つかりません");
      else copies.push({ from, to: within(dstDir, version.file) });
    }
  }

  const srcImages = src.liveImagesDir(live.id);
  const dstImages = dst.liveImagesDir(live.id);
  for (const [slot, file] of Object.entries(live.settings.images)) {
    if (!file) continue;
    if (!isPlainName(file)) throw new HttpError(422, "エクスポートしたフォルダのファイルパスが不正です");
    const from = within(srcImages, file);
    if (!(await readable(src.workspace, from))) problems.push({ songName: "ライブの画像", asset: slot, reason: "ファイルが見つかりません" });
    else copies.push({ from, to: within(dstImages, file) });
  }

  return { problems, copies, songs };
}

// 計画どおりに書く。素材ファイル → 曲 → 台帳 → ライブの順なので、素材が欠けたライブはできない。
// 動画・画像は id や uuid の名前で追記だけなので、すでにあれば同じものとして書き直さない
async function commit(dst: Storage, live: Live, copies: Copy[], songs: Map<string, Song>) {
  let files = 0;
  let bytes = 0;
  for (const { from, to } of [...[...songs.values()].flatMap((s) => (s.audio ? [s.audio] : [])), ...copies]) {
    if (await isFile(to)) continue;
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(from, to);
    files++;
    bytes += (await stat(to)).size;
  }

  for (const [songId, { project, ledger, versionIds }] of songs) {
    // 制作データ（歌詞・タイミング）は再生に要らないので、server が解釈する項目だけ入れる。
    // 先にある曲は、制作側のデータを消さないよう書き換えない
    const exists = await dst.readProject(live.id, songId).then(
      () => true,
      () => false,
    );
    if (!exists) {
      const { name, audio, alignment } = project;
      await dst.writeProject(live.id, { schemaVersion: SCHEMA_VERSION, id: songId, name, audio, alignment });
    }
    for (const version of ledger.filter((v) => versionIds.has(v.id))) {
      await dst.addVersion(live.id, songId, async (existing) => ({ version, created: !existing.some((v) => v.id === version.id) }));
    }
  }
  await dst.writeLive(live);
  return { files, bytes };
}

// 先にある曲と、エクスポートした曲が同じ音源か。違う音源が入ると再生位置がずれるので取り込まない
async function audioConflicts(dst: Storage, liveId: string, songs: Map<string, Song>): Promise<Problem[]> {
  const problems: Problem[] = [];
  for (const [songId, song] of songs) {
    const existing = await dst.readProject(liveId, songId).catch(() => null);
    if (!existing) continue;
    if (existing.audio?.sha256 !== song.project.audio?.sha256) {
      problems.push({ songName: existing.name, asset: "音源", reason: "同じ曲ですが、音源が違います" });
    }
    song.audio = null;
  }
  return problems;
}

export function packagesRoutes(storage: Storage) {
  const app = new Hono();

  app.post("/api/lives/:id/package", async (c) => {
    assertJson(c.req.header("content-type"));
    const live = await storage.readLive(c.req.param("id"));
    const body = await c.req.json().catch(() => null);
    assertAbsolute(body?.dir);
    await assertEmptyDir(body.dir);

    const dst = createStorage(body.dir);
    const { problems, copies, songs } = await plan(storage, dst, live);
    if (problems.length > 0) return c.json({ detail: "再生に必要な素材が足りません", problems }, 409);

    // 数 GB になりうるので、書き始める前に必要なものがそろっていることを確かめてある
    const { files, bytes } = await commit(dst, live, copies, songs);
    return c.json({ dir: body.dir, songs: songs.size, files, bytes });
  });

  // エクスポートしたライブを、この workspace へ取り込む
  app.post("/api/packages/import", async (c) => {
    assertJson(c.req.header("content-type"));
    const body = await c.req.json().catch(() => null);
    assertAbsolute(body?.dir);

    const src = createStorage(body.dir);
    const lives = await src.listLives().catch(() => []);
    if (lives.length !== 1) throw new HttpError(422, "エクスポートしたライブのフォルダではありません（ライブが 1 つ入ったフォルダを選んでください）");
    await assertTrusted(src.workspace, path.join(body.dir, "lives", lives[0].id, "live.json"));
    const live = await src.readLive(lives[0].id);

    const { problems, copies, songs } = await plan(src, storage, live);
    if (problems.length > 0) return c.json({ detail: "エクスポートしたフォルダに再生に必要な素材が足りません", problems }, 409);
    const conflicts = await audioConflicts(storage, live.id, songs);
    if (conflicts.length > 0) return c.json({ detail: "取り込めない曲があります", problems: conflicts }, 409);

    const exists = await storage.readLive(live.id).then(
      () => true,
      () => false,
    );
    if (exists && body.replaceLive !== true) return c.json({ detail: "同じライブがすでにあります", code: "live-exists", name: live.name }, 409);

    const { files, bytes } = await commit(storage, live, copies, songs);
    // 置き換えで使わなくなった画像を残さない
    const used = new Set(Object.values(live.settings.images));
    const dir = storage.liveImagesDir(live.id);
    for (const name of await readdir(dir).catch(() => [])) {
      if (!used.has(name)) await rm(path.join(dir, name), { force: true });
    }
    return c.json({ liveId: live.id, name: live.name, songs: songs.size, files, bytes });
  });

  return app;
}
