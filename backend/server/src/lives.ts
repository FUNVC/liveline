// ライブ（セットリストと、曲ごとに使う素材バージョンの選択）

import { randomUUID } from "node:crypto";
import type { AssetVersion, Live, SetlistItem } from "@textalive/shared";
import { Hono } from "hono";
import { HttpError } from "./errors.ts";
import type { Storage } from "./storage.ts";

const isId = (v: unknown): v is string => typeof v === "string" && v !== "";

// 保存する前に、曲とバージョンが実在し、バージョンの種類が合っているか確かめる。
// 台帳は追記だけなので、一度選べたバージョンが消えて参照が切れることはない
async function parseSetlist(storage: Storage, value: unknown): Promise<SetlistItem[]> {
  if (!Array.isArray(value)) throw new HttpError(422, "setlist が必要です");
  const ledgers = new Map<string, AssetVersion[]>();
  const items: SetlistItem[] = [];
  for (const raw of value) {
    const { id, songId, lyricVersionId = null, motionVersionId = null } = raw ?? {};
    if (!isId(id) || !isId(songId)) throw new HttpError(422, "セットリストの項目に id と songId が必要です");
    if (items.some((item) => item.id === id)) throw new HttpError(422, "セットリストの項目 id が重複しています");
    if (!ledgers.has(songId)) {
      const exists = await storage.readProject(songId).then(
        () => true,
        () => false,
      );
      if (!exists) throw new HttpError(422, "存在しない曲です");
      ledgers.set(songId, await storage.readVersions(songId));
    }
    const ledger = ledgers.get(songId)!;
    const check = (versionId: unknown, kind: AssetVersion["kind"]) => {
      if (versionId === null) return null;
      if (!ledger.some((v) => v.id === versionId && v.kind === kind)) {
        throw new HttpError(422, `存在しない ${kind} のバージョンです`);
      }
      return versionId as string;
    };
    items.push({ id, songId, lyricVersionId: check(lyricVersionId, "lyric"), motionVersionId: check(motionVersionId, "motion") });
  }
  return items;
}

export function livesRoutes(storage: Storage) {
  const app = new Hono();

  app.get("/api/lives", async (c) => c.json(await storage.listLives()));

  app.post("/api/lives", async (c) => {
    const body = await c.req.json().catch(() => null);
    if (!isId(body?.name)) throw new HttpError(422, "name が必要です");
    const live: Live = { id: randomUUID(), name: body.name, setlist: [] };
    await storage.writeLive(live);
    return c.json(live);
  });

  app.get("/api/lives/:id", async (c) => c.json(await storage.readLive(c.req.param("id"))));

  app.put("/api/lives/:id", async (c) => {
    const { id } = await storage.readLive(c.req.param("id"));
    const body = await c.req.json().catch(() => null);
    if (!isId(body?.name)) throw new HttpError(422, "name が必要です");
    const live: Live = { id, name: body.name, setlist: await parseSetlist(storage, body.setlist) };
    await storage.writeLive(live);
    return c.json(live);
  });

  return app;
}
