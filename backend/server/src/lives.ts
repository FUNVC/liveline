// ライブ（セットリストと、曲ごとに使う素材バージョンの選択）

import { randomUUID } from "node:crypto";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  DEFAULT_LIVE_SETTINGS,
  FIXTURE_IDS,
  MAX_ADDRESS,
  OUTPUT_ROLES,
  LIVE_IMAGE_SLOTS,
  LATEST_VERSION,
  MAX_FADE_SEC,
  type AssetVersion,
  type Live,
  type LiveImageSlot,
  type LiveSettings,
  type OutputSettings,
  type SetlistItem,
  type TransitionMode,
} from "@liveline/shared";
import { Hono } from "hono";
import { HttpError } from "./errors.ts";
import { serveFile } from "./files.ts";
import type { Storage } from "./storage.ts";

const IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp"];
const TRANSITION_MODES: TransitionMode[] = ["cut", "fadeOutIn", "crossfade"];

const offset = (v: unknown) => {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new HttpError(422, "開始オフセットは数値にしてください");
  return v;
};

const isId = (v: unknown): v is string => typeof v === "string" && v !== "";

// 保存する前に、曲がこのライブにあり、バージョンが実在し、バージョンの種類が合っているか確かめる。
// 台帳は追記だけなので、一度選べたバージョンが消えて参照が切れることはない
async function parseSetlist(storage: Storage, liveId: string, value: unknown): Promise<SetlistItem[]> {
  if (!Array.isArray(value)) throw new HttpError(422, "setlist が必要です");
  const ledgers = new Map<string, AssetVersion[]>();
  const items: SetlistItem[] = [];
  for (const raw of value) {
    const { id, songId, lyricVersionId = null, motionVersionId = null, lightingVersionId = null, lyricOffsetMs = 0, motionOffsetMs = 0 } = raw ?? {};
    if (!isId(id) || !isId(songId)) throw new HttpError(422, "セットリストの項目に id と songId が必要です");
    if (items.some((item) => item.id === id)) throw new HttpError(422, "セットリストの項目 id が重複しています");
    if (!ledgers.has(songId)) {
      const exists = await storage.readProject(liveId, songId).then(
        () => true,
        () => false,
      );
      if (!exists) throw new HttpError(422, "このライブにない曲です");
      ledgers.set(songId, await storage.readVersions(liveId, songId));
    }
    const ledger = ledgers.get(songId)!;
    const check = (versionId: unknown, kind: AssetVersion["kind"]) => {
      if (versionId === null || versionId === LATEST_VERSION) return versionId;
      if (!ledger.some((v) => v.id === versionId && v.kind === kind)) {
        throw new HttpError(422, `存在しない ${kind} のバージョンです`);
      }
      return versionId as string;
    };
    items.push({
      id,
      songId,
      lyricVersionId: check(lyricVersionId, "lyric"),
      motionVersionId: check(motionVersionId, "motion"),
      lightingVersionId: check(lightingVersionId, "lighting"),
      lyricOffsetMs: offset(lyricOffsetMs),
      motionOffsetMs: offset(motionOffsetMs),
    });
  }
  return items;
}

const fadeSec = (v: unknown, label: string) => {
  if (typeof v !== "number" || !(v >= 0 && v <= MAX_FADE_SEC)) throw new HttpError(422, `${label}は 0〜${MAX_FADE_SEC} 秒で指定してください`);
  return v;
};

const pick = <K extends string, T>(keys: readonly K[], read: (key: K) => T) => Object.fromEntries(keys.map((k) => [k, read(k)])) as Record<K, T>;

const idOrNull = (v: unknown, label: string) => {
  if (v !== null && typeof v !== "string") throw new HttpError(422, `${label}は文字列か null にしてください`);
  return v;
};

const unitInterval = (v: unknown) => {
  if (typeof v !== "number" || !(v >= 0 && v <= 1)) throw new HttpError(422, "リリックビデオの明るさは 0〜1 にしてください");
  return v;
};

function parseOutputs(value: unknown): OutputSettings {
  const { displayIds, audioDeviceId, offsetsMs, lyricBrightness, fixtures } = (value ?? {}) as Partial<Record<keyof OutputSettings, any>>;
  return {
    displayIds: pick(OUTPUT_ROLES, (role) => idOrNull(displayIds?.[role], "ディスプレイ")),
    audioDeviceId: idOrNull(audioDeviceId, "音声の出力先"),
    offsetsMs: pick(OUTPUT_ROLES, (role) => {
      const v = offsetsMs?.[role];
      if (typeof v !== "number" || !Number.isFinite(v)) throw new HttpError(422, "映像の補正は数値にしてください");
      return v;
    }),
    lyricBrightness: unitInterval(lyricBrightness),
    fixtures: pick(FIXTURE_IDS, (id) => {
      const { address, delayMs, fadeMs } = fixtures?.[id] ?? {};
      if (address !== null && !(Number.isInteger(address) && address >= 1 && address <= MAX_ADDRESS)) {
        throw new HttpError(422, `器具 ${id} のアドレスは 1〜${MAX_ADDRESS} にしてください`);
      }
      if (typeof delayMs !== "number" || !(delayMs >= 0)) throw new HttpError(422, `器具 ${id} の遅延は 0 以上にしてください`);
      if (typeof fadeMs !== "number" || !(fadeMs >= 0)) throw new HttpError(422, `器具 ${id} のフェードは 0 以上にしてください`);
      return { address, delayMs, fadeMs };
    }),
  };
}

// 画像のファイル名はサーバーが管理する値なので、クライアントから受け取らず current のものを使う。
// 出力の設定は再生中にも変えるので専用の API で保存し、ここでは current のものを使う（セットリストの保存で古い値に戻さない）
function parseSettings(value: unknown, current: LiveSettings): LiveSettings {
  const { transition, endFadeSec } = (value ?? {}) as Partial<LiveSettings>;
  if (!transition || !TRANSITION_MODES.includes(transition.mode)) throw new HttpError(422, "settings.transition.mode が必要です");
  return {
    transition: {
      mode: transition.mode,
      fadeOutSec: fadeSec(transition.fadeOutSec, "フェードアウト時間"),
      fadeInSec: fadeSec(transition.fadeInSec, "フェードイン時間"),
    },
    endFadeSec: fadeSec(endFadeSec, "終了画像のフェード時間"),
    images: current.images,
    outputs: current.outputs,
  };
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
    const setlist = await parseSetlist(storage, id, body.setlist);
    return c.json(
      await storage.updateLive(id, (live) => ({
        id,
        name: body.name,
        setlist,
        settings: parseSettings(body.settings, live.settings),
      })),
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
