// 再生パッケージ。ライブで選んだ素材だけを、workspace と同じ構成のフォルダへ書き出す。
// 移動先では TEXTALIVE_WORKSPACE にそのフォルダを指定すれば、制作側の workspace がなくても再生できる。

import { copyFile, mkdir, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AssetVersion, Live } from "@textalive/shared";
import { Hono } from "hono";
import { HttpError } from "./errors.ts";
import { SCHEMA_VERSION, type Storage } from "./storage.ts";

type Problem = { songName: string; asset: string; reason: string };

type Copy = { from: string; to: string };

const isFile = async (file: string) => (await stat(file).catch(() => null))?.isFile() ?? false;

// 出力先は、存在しないか空のフォルダだけ使う（既存のファイルを上書きしないため）
async function assertEmptyDir(dir: string) {
  if (!path.isAbsolute(dir)) throw new HttpError(422, "dir は絶対パスで指定してください");
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
    throw new HttpError(409, "出力先をフォルダとして読めません");
  }
  if (names.length > 0) throw new HttpError(409, "出力先が空のフォルダではありません");
}

// 再生に必要なファイルのコピー計画を作る。必須素材の不足は problems に集める
async function plan(storage: Storage, live: Live, dest: string) {
  const problems: Problem[] = [];
  const copies: Copy[] = [];
  const jsons: { file: string; data: unknown }[] = [];
  // 曲ごとに、パッケージへ入れる台帳（選ばれたバージョンだけ）を作る
  const used = new Map<string, { ledger: AssetVersion[]; versionIds: Set<string> }>();
  if (live.setlist.length === 0) problems.push({ songName: "セットリスト", asset: "曲", reason: "曲がありません" });

  for (const item of live.setlist) {
    const project = await storage.readProject(item.songId);
    const first = !used.has(item.songId);
    if (first) used.set(item.songId, { ledger: await storage.readVersions(item.songId), versionIds: new Set() });
    const { ledger, versionIds } = used.get(item.songId)!;
    const problem = (asset: string, reason: string) => problems.push({ songName: project.name, asset, reason });

    if (first) {
      const songDir = storage.projectDir(item.songId);
      if (!project.audio) problem("音源", "音源がありません");
      else if (!(await isFile(path.join(songDir, project.audio.path)))) problem("音源", "ファイルが見つかりません");
      else copies.push({ from: path.join(songDir, project.audio.path), to: path.join(dest, "projects", item.songId, project.audio.path) });
      // 制作データ（歌詞・タイミング）は再生に要らないので、server が解釈する項目だけ残す
      const { id, name, audio, alignment } = project;
      jsons.push({
        file: path.join(dest, "projects", item.songId, "project.json"),
        data: { schemaVersion: SCHEMA_VERSION, id, name, audio, alignment },
      });
    }

    for (const [kind, asset, versionId] of [
      ["lyric", "リリック映像", item.lyricVersionId],
      ["motion", "モーション映像", item.motionVersionId],
    ] as const) {
      if (!versionId) {
        problem(asset, "バージョンが選ばれていません");
        continue;
      }
      const version = ledger.find((v) => v.id === versionId && v.kind === kind);
      if (!version) {
        problem(asset, "選ばれたバージョンが見つかりません");
        continue;
      }
      if (versionIds.has(version.id)) continue;
      versionIds.add(version.id);
      const from = path.join(storage.projectDir(item.songId), version.file);
      if (!(await isFile(from))) problem(asset, "ファイルが見つかりません");
      else copies.push({ from, to: path.join(dest, "projects", item.songId, version.file) });
    }
  }

  for (const [songId, { ledger, versionIds }] of used) {
    jsons.push({
      file: path.join(dest, "projects", songId, "versions.json"),
      data: ledger.filter((v) => versionIds.has(v.id)),
    });
  }

  for (const [slot, file] of Object.entries(live.settings.images)) {
    if (!file) continue;
    const from = path.join(storage.liveImagesDir(live.id), file);
    if (!(await isFile(from))) problems.push({ songName: "ライブの画像", asset: slot, reason: "ファイルが見つかりません" });
    else copies.push({ from, to: path.join(dest, "lives", live.id, "images", file) });
  }
  jsons.push({ file: path.join(dest, "lives", `${live.id}.json`), data: live });

  return { problems, copies, jsons, songs: used.size };
}

export function packagesRoutes(storage: Storage) {
  const app = new Hono();

  app.post("/api/lives/:id/package", async (c) => {
    // 任意の場所へ書き込む API なので、他サイトのページからのフォーム送信（単純リクエスト）を通さない。
    // application/json は CORS のプリフライトが要るため、このサーバーは CORS を許可しない限り他のオリジンから呼ばれない
    if (!c.req.header("content-type")?.startsWith("application/json")) throw new HttpError(415, "Content-Type は application/json にしてください");
    const live = await storage.readLive(c.req.param("id"));
    const body = await c.req.json().catch(() => null);
    if (typeof body?.dir !== "string" || body.dir === "") throw new HttpError(422, "dir が必要です");
    await assertEmptyDir(body.dir);

    const { problems, copies, jsons, songs } = await plan(storage, live, body.dir);
    if (problems.length > 0) return c.json({ detail: "再生に必要な素材が足りません", problems }, 409);

    // 数 GB になりうるので、書き始める前に必要なものがそろっていることを確かめてある
    let bytes = 0;
    for (const { from, to } of copies) {
      await mkdir(path.dirname(to), { recursive: true });
      await copyFile(from, to);
      bytes += (await stat(to)).size;
    }
    for (const { file, data } of jsons) {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, JSON.stringify(data, null, 2), "utf-8");
    }
    return c.json({ dir: body.dir, songs, files: copies.length, bytes });
  });

  return app;
}
