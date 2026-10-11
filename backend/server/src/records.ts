// workspace に保存するファイル（project.json・versions.json・live.json）の読み込み。
// ファイルの種類ごとに、JSON の解釈・古い形からのマイグレーション・形の検証を 1 つの関数で行う。
// 取り込んだ zip の中身も、同じ関数で確かめる

import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  DEFAULT_LYRIC_BRIGHTNESS,
  DEFAULT_OUTPUT_SETTINGS,
  LIGHT_GROUPS,
  FIXTURE_IDS,
  LIVE_IMAGE_SLOTS,
  MAX_ADDRESS,
  MAX_FADE_SEC,
  OUTPUT_ROLES,
  type AssetVersion,
  type Live,
  type LiveImageSlot,
  type LiveSettings,
  type OutputSettings,
  type ProjectCore,
  type SetlistItem,
  type TransitionMode,
} from "@liveline/shared";
import { BrokenFileError, HttpError } from "./errors.ts";

export const SCHEMA_VERSION = 4;

// server が中身を解釈しないフィールドは、そのまま通す
export type ProjectData = ProjectCore & Record<string, unknown>;

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const SHA256 = /^[0-9a-f]{64}$/;

// 曲のフォルダからの音源のパス。ファイルの配信に使うので、英数字だけの拡張子の決まった名前だけ通す（音源の登録・取り込みで共通）
export const AUDIO_PATH = /^assets\/audio\.[a-z0-9]{1,8}$/;

export const IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp"];

// バージョンのファイルは、曲のフォルダの assets/versions/<バージョン id>/ の直下だけ。"." で始まる名前（".." など）は通さない
const VERSION_FILE = /^assets\/versions\/([^/]+)\/[A-Za-z0-9_-][A-Za-z0-9._-]*$/;

const TRANSITION_MODES: TransitionMode[] = ["cut", "fadeOutIn", "crossfade"];

const isObject = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null && !Array.isArray(v);

export const isId = (v: unknown): v is string => typeof v === "string" && v !== "";

const pick = <K extends string, T>(keys: readonly K[], read: (key: K) => T) => Object.fromEntries(keys.map((k) => [k, read(k)])) as Record<K, T>;

const offset = (v: unknown) => {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new HttpError(422, "開始オフセットは数値にしてください");
  return v;
};

const fadeSec = (v: unknown, label: string) => {
  if (typeof v !== "number" || !(v >= 0 && v <= MAX_FADE_SEC)) throw new HttpError(422, `${label}は 0〜${MAX_FADE_SEC} 秒で指定してください`);
  return v;
};

const idOrNull = (v: unknown, label: string) => {
  if (v !== null && typeof v !== "string") throw new HttpError(422, `${label}は文字列か null にしてください`);
  return v;
};

const unitInterval = (v: unknown) => {
  if (typeof v !== "number" || !(v >= 0 && v <= 1)) throw new HttpError(422, "リリックビデオの明るさは 0〜1 にしてください");
  return v;
};

const bool = (v: unknown, label: string) => {
  if (typeof v !== "boolean") throw new HttpError(422, `${label}は true か false にしてください`);
  return v;
};

// 項目の形だけを確かめる。曲やバージョンがこのライブにあるかは、保存の API で確かめる。
// 開始オフセットを足す前に保存したセットリストには、オフセットがない
export function parseSetlistItem(raw: unknown): SetlistItem {
  const { id, songId, lyricVersionId = null, motionVersionId = null, lightingVersionId = null, lyricOffsetMs = 0, motionOffsetMs = 0 } = isObject(raw) ? raw : {};
  if (!isId(id) || !isId(songId)) throw new HttpError(422, "セットリストの項目に id と songId が必要です");
  return {
    id,
    songId,
    lyricVersionId: idOrNull(lyricVersionId, "リリック映像のバージョン"),
    motionVersionId: idOrNull(motionVersionId, "モーション映像のバージョン"),
    lightingVersionId: idOrNull(lightingVersionId, "照明のバージョン"),
    lyricOffsetMs: offset(lyricOffsetMs),
    motionOffsetMs: offset(motionOffsetMs),
  };
}

// 曲ページは 1 曲につき 1 項目を前提にしているので、同じ曲を 2 回入れさせない
export function assertUniqueItems(setlist: SetlistItem[]) {
  if (new Set(setlist.map((item) => item.id)).size !== setlist.length) throw new HttpError(422, "セットリストの項目 id が重複しています");
  if (new Set(setlist.map((item) => item.songId)).size !== setlist.length) throw new HttpError(422, "同じ曲はセットリストに 1 回だけ入れられます");
}

export function parseTransition(value: unknown): Pick<LiveSettings, "transition" | "endFadeSec"> {
  const { transition, endFadeSec } = (value ?? {}) as Partial<LiveSettings>;
  if (!transition || !TRANSITION_MODES.includes(transition.mode)) throw new HttpError(422, "settings.transition.mode が必要です");
  return {
    transition: {
      mode: transition.mode,
      fadeOutSec: fadeSec(transition.fadeOutSec, "フェードアウト時間"),
      fadeInSec: fadeSec(transition.fadeInSec, "フェードイン時間"),
    },
    endFadeSec: fadeSec(endFadeSec, "終了画像のフェード時間"),
  };
}

export function parseOutputs(value: unknown): OutputSettings {
  const { displayIds, audioDeviceId, offsetsMs, lyricBrightness, fadeCorrection, lightingEnabled, fixtures } = (value ?? {}) as Partial<Record<keyof OutputSettings, any>>;
  return {
    displayIds: pick(OUTPUT_ROLES, (role) => idOrNull(displayIds?.[role], "ディスプレイ")),
    audioDeviceId: idOrNull(audioDeviceId, "音声の出力先"),
    offsetsMs: pick(OUTPUT_ROLES, (role) => {
      const v = offsetsMs?.[role];
      if (typeof v !== "number" || !Number.isFinite(v)) throw new HttpError(422, "映像の補正は数値にしてください");
      return v;
    }),
    lyricBrightness: unitInterval(lyricBrightness),
    fadeCorrection: bool(fadeCorrection, "フェード補正"),
    lightingEnabled: pick(LIGHT_GROUPS, (group) => bool(lightingEnabled?.[group], "照明のオン・オフ")),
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

// v1 の groundTruth（評価用の手打ち）は、v2 では taps になる。v1 の歌詞はすべて TextAlive からの取り込み。
// AI 補正の結果（v2 の timings.candidate と v3 の ai）は、v4 で廃止した
function migrateProject(data: Record<string, any>): ProjectData {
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

// id がフォルダ名と違う project.json（フォルダの複製などで起きる）は、保存先を取り違えないよう読めない扱いにする
export function parseProject(raw: unknown, songId: string): ProjectData {
  if (!isObject(raw)) throw new Error("オブジェクトではありません");
  const data = migrateProject(raw);
  if (data.id !== songId) throw new Error("id がフォルダ名と違います");
  if (typeof data.name !== "string") throw new Error("name がありません");
  data.audio ??= null;
  const { audio } = data;
  if (audio !== null) {
    if (!isObject(audio) || !AUDIO_PATH.test(audio.path) || !SHA256.test(audio.sha256) || typeof audio.durationMs !== "number" || typeof audio.originalName !== "string") {
      throw new Error("audio が不正です");
    }
  }
  return data;
}

// source と lit を足す前に登録したバージョンには、これらがない
export function parseLedger(raw: unknown): AssetVersion[] {
  if (!Array.isArray(raw)) throw new Error("配列ではありません");
  for (const v of raw) {
    if (!isObject(v) || !UUID.test(v.id) || !["lyric", "motion", "lighting"].includes(v.kind)) throw new Error("バージョンの id か kind が不正です");
    if (typeof v.file !== "string" || VERSION_FILE.exec(v.file)?.[1] !== v.id) throw new Error(`バージョン ${v.id} のファイルのパスが不正です`);
    if (v.kind === "lyric") v.source ??= "export";
    if (v.kind === "motion") v.lit ??= false;
  }
  return raw;
}

// 画像は lives/<id>/images/ の直下の "<スロット>-<uuid><拡張子>"。ほかの形はワークスペースの外を指しうるので通さない
function imageName(value: unknown, slot: LiveImageSlot): string | null {
  if (value === null) return null;
  const ext = typeof value === "string" ? path.extname(value) : "";
  if (typeof value !== "string" || !IMAGE_EXTENSIONS.includes(ext) || !value.startsWith(`${slot}-`) || !UUID.test(value.slice(slot.length + 1, -ext.length))) {
    throw new Error(`画像 ${slot} のファイル名が不正です`);
  }
  return value;
}

export function parseLive(raw: unknown, liveId: string): Live {
  if (!isObject(raw)) throw new Error("オブジェクトではありません");
  const { id, name, setlist, settings } = raw;
  if (id !== liveId) throw new Error("id がフォルダ名と違います");
  if (typeof name !== "string") throw new Error("name がありません");
  if (!Array.isArray(setlist)) throw new Error("setlist がありません");
  if (!isObject(settings) || !isObject(settings.images) || !isObject(settings.outputs)) throw new Error("settings が不正です");
  const { outputs, images } = settings;
  return {
    id,
    name,
    setlist: setlist.map(parseSetlistItem),
    settings: {
      ...parseTransition(settings),
      images: pick(LIVE_IMAGE_SLOTS, (slot) => imageName(images[slot] ?? null, slot)),
      // 保存済みのライブで省略された照明設定には既定値を使う
      outputs: parseOutputs({
        ...outputs,
        lyricBrightness: outputs.lyricBrightness ?? DEFAULT_LYRIC_BRIGHTNESS,
        fadeCorrection: outputs.fadeCorrection ?? true,
        lightingEnabled: outputs.lightingEnabled ?? DEFAULT_OUTPUT_SETTINGS.lightingEnabled,
        fixtures: isObject(outputs.fixtures) ? pick(FIXTURE_IDS, (f) => ({ fadeMs: 0, ...outputs.fixtures[f] })) : undefined,
      }),
    },
  };
}

// ファイルがなければ undefined。JSON として読めない・形が合わなければ BrokenFileError
async function readRecord<T>(file: string, parse: (raw: unknown) => T): Promise<T | undefined> {
  let text: string;
  try {
    text = await readFile(file, "utf-8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw e;
  }
  try {
    return parse(JSON.parse(text));
  } catch (e) {
    throw new BrokenFileError(path.basename(file), (e as Error).message);
  }
}

export const readProjectFile = (file: string, songId: string) => readRecord(file, (raw) => parseProject(raw, songId));
export const readLedgerFile = (file: string) => readRecord(file, parseLedger);
export const readLiveFile = (file: string, liveId: string) => readRecord(file, (raw) => parseLive(raw, liveId));
