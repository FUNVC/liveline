// ライブ（セットリストと、曲ごとに使う素材バージョンの選択）

import { randomUUID } from "node:crypto";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { DEFAULT_LIVE_SETTINGS, LIVE_IMAGE_SLOTS, LATEST_VERSION, type AssetVersion, type Live, type LiveImageSlot, type LiveSettings, type SetlistItem } from "@liveline/shared";
import { Hono } from "hono";
import { BrokenFileError, HttpError } from "./errors.ts";
import { serveFile } from "./files.ts";
import { isId, parseOutputs, parseSetlistItem, parseTransition } from "./records.ts";
import type { Storage } from "./storage.ts";

const IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp"];

// 曲の台帳。曲がこのライブになければ 422。
// project.json や台帳が壊れていても曲はあるので、名前や曲順の保存は止めない。台帳が読めなければ null（バージョンを確かめられない）
async function ledgerOf(storage: Storage, liveId: string, songId: string): Promise<AssetVersion[] | null> {
  try {
    await storage.readProject(liveId, songId);
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) throw new HttpError(422, "このライブにない曲です");
    if (!(e instanceof BrokenFileError)) throw e;
  }
  try {
    return await storage.readVersions(liveId, songId);
  } catch (e) {
    if (e instanceof BrokenFileError) return null;
    throw e;
  }
}

const VERSION_FIELDS = [
  ["lyricVersionId", "lyric"],
  ["motionVersionId", "motion"],
  ["lightingVersionId", "lighting"],
] as const;

// セットリストの 1 項目の保存で変えられる項目
const ITEM_FIELDS = ["lyricVersionId", "motionVersionId", "lightingVersionId", "lyricOffsetMs", "motionOffsetMs"] as const;

// 保存する前に、曲がこのライブにあり、バージョンが実在し、バージョンの種類が合っているか確かめる。
// 台帳は追記だけなので、一度選べたバージョンが消えて参照が切れることはない。
// 台帳が読めない曲は、保存済みの選択（current）から変えていない選択だけを通す
async function checkVersions(storage: Storage, liveId: string, items: SetlistItem[], current: SetlistItem[]) {
  const ledgers = new Map<string, AssetVersion[] | null>();
  for (const item of items) {
    if (!ledgers.has(item.songId)) ledgers.set(item.songId, await ledgerOf(storage, liveId, item.songId));
    const ledger = ledgers.get(item.songId)!;
    const saved = current.find((i) => i.id === item.id && i.songId === item.songId);
    for (const [field, kind] of VERSION_FIELDS) {
      const versionId = item[field];
      if (versionId === null || versionId === LATEST_VERSION) continue;
      if (ledger === null) {
        if (saved?.[field] !== versionId) throw new HttpError(422, `versions.json が壊れているので、${kind} のバージョンを選べません`);
      } else if (!ledger.some((v) => v.id === versionId && v.kind === kind)) {
        throw new HttpError(422, `存在しない ${kind} のバージョンです`);
      }
    }
  }
}

async function parseSetlist(storage: Storage, liveId: string, value: unknown, current: SetlistItem[]): Promise<SetlistItem[]> {
  if (!Array.isArray(value)) throw new HttpError(422, "setlist が必要です");
  const items = value.map(parseSetlistItem);
  if (new Set(items.map((item) => item.id)).size !== items.length) throw new HttpError(422, "セットリストの項目 id が重複しています");
  await checkVersions(storage, liveId, items, current);
  return items;
}

// 画像のファイル名はサーバーが管理する値なので、クライアントから受け取らず current のものを使う。
// 出力の設定は再生中にも変えるので専用の API で保存し、ここでは current のものを使う（セットリストの保存で古い値に戻さない）
function parseSettings(value: unknown, current: LiveSettings): LiveSettings {
  return { ...parseTransition(value), images: current.images, outputs: current.outputs };
}

function imageSlot(value: string): LiveImageSlot {
  if (!(LIVE_IMAGE_SLOTS as readonly string[]).includes(value)) throw new HttpError(404);
  return value as LiveImageSlot;
}

// スロットの画像のうち keep 以外を消す（拡張子が変わった置き換えで、古いファイルを残さない）
async function removeSlotFiles(dir: string, slot: LiveImageSlot, keep: string | null) {
  const names = await readdir(dir).catch(() => []);
  await Promise.all(
    names.filter((n) => n.startsWith(`${slot}-`) && n !== keep).map((n) => rm(path.join(dir, n), { force: true })),
  );
}

export function livesRoutes(storage: Storage) {
  const app = new Hono();

  app.get("/api/lives", async (c) => c.json(await storage.listLives()));

  app.post("/api/lives", async (c) => {
    const body = await c.req.json().catch(() => null);
    if (!isId(body?.name)) throw new HttpError(422, "name が必要です");
    const live: Live = { id: randomUUID(), name: body.name, setlist: [], settings: DEFAULT_LIVE_SETTINGS };
    await storage.writeLive(live);
    return c.json(live);
  });

  app.get("/api/lives/:id", async (c) => c.json(await storage.readLive(c.req.param("id"))));

  app.put("/api/lives/:id", async (c) => {
    const id = c.req.param("id");
    await storage.readLive(id);
    const body = await c.req.json().catch(() => null);
    if (!isId(body?.name)) throw new HttpError(422, "name が必要です");
    return c.json(
      await storage.updateLive(id, async (live) => ({
        id,
        name: body.name,
        setlist: await parseSetlist(storage, id, body.setlist, live.setlist),
        settings: parseSettings(body.settings, live.settings),
      })),
    );
  });

  // セットリストの 1 項目だけを変える。続けて操作しても前の変更が消えないよう、ライブの更新の中で読み直した項目に当てる。
  // body は id と songId 以外の項目の一部で、応答は更新後のライブ全体
  app.patch("/api/lives/:id/setlist/:itemId", async (c) => {
    const id = c.req.param("id");
    const itemId = c.req.param("itemId");
    await storage.readLive(id);
    const body = await c.req.json().catch(() => null);
    if (typeof body !== "object" || body === null || Array.isArray(body)) throw new HttpError(422, "object が必要です");
    const changes = Object.fromEntries(ITEM_FIELDS.filter((k) => k in body).map((k) => [k, body[k]]));
    return c.json(
      await storage.updateLive(id, async (live) => {
        const current = live.setlist.find((item) => item.id === itemId);
        if (!current) throw new HttpError(404);
        const item = parseSetlistItem({ ...current, ...changes });
        await checkVersions(storage, id, [item], live.setlist);
        return { ...live, setlist: live.setlist.map((i) => (i.id === itemId ? item : i)) };
      }),
    );
  });

  app.put("/api/lives/:id/outputs", async (c) => {
    const id = c.req.param("id");
    await storage.readLive(id);
    const outputs = parseOutputs(await c.req.json().catch(() => null));
    return c.json(await storage.updateLive(id, (live) => ({ ...live, settings: { ...live.settings, outputs } })));
  });

  // 画像は本体をそのまま受け取る。スロットごとに 1 枚で、置き換えると古いファイルは消える
  app.put("/api/lives/:id/images/:slot", async (c) => {
    const id = c.req.param("id");
    const slot = imageSlot(c.req.param("slot"));
    await storage.readLive(id);
    const ext = path.extname(c.req.query("name") ?? "").toLowerCase();
    if (!IMAGE_EXTENSIONS.includes(ext)) throw new HttpError(422, `対応する形式は ${IMAGE_EXTENSIONS.join(" ")} です`);
    const bytes = Buffer.from(await c.req.arrayBuffer());
    if (bytes.length === 0) throw new HttpError(422, "画像が必要です");
    const dir = storage.liveImagesDir(id);
    // 置き換えるたびに名前が変わるので、画面側は URL が違えば新しい画像だと分かる
    const file = `${slot}-${randomUUID()}${ext}`;
    return c.json(await storage.updateLive(id, async (live) => {
      // ライブのエクスポート・取り込みと重ならないよう、ファイルもライブの更新の中で置く
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, file), bytes);
      await removeSlotFiles(dir, slot, file);
      return { ...live, settings: { ...live.settings, images: { ...live.settings.images, [slot]: file } } };
    }));
  });

  app.delete("/api/lives/:id/images/:slot", async (c) => {
    const id = c.req.param("id");
    const slot = imageSlot(c.req.param("slot"));
    await storage.readLive(id);
    return c.json(await storage.updateLive(id, async (live) => {
      await removeSlotFiles(storage.liveImagesDir(id), slot, null);
      return { ...live, settings: { ...live.settings, images: { ...live.settings.images, [slot]: null } } };
    }));
  });

  app.get("/api/lives/:id/images/:slot", async (c) => {
    const id = c.req.param("id");
    const file = (await storage.readLive(id)).settings.images[imageSlot(c.req.param("slot"))];
    if (!file) throw new HttpError(404);
    return serveFile(c.req.raw, path.join(storage.liveImagesDir(id), file));
  });

  return app;
}
