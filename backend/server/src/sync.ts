// 同期の取り込み。同じライブがすでにあるとき、zip といまのライブの違いを要素ごとに調べ、選んだ要素だけを取り込む。
//
// 要素は、曲ごとの「歌詞・タイミング」「リリックビデオの設定」「照明の作業内容」「音源」「素材バージョン（1 つずつ）」「ライブで使うバージョン・オフセット」と、
// ライブ全体の「セットリストの構成」「切り替えの設定」「画像」。曲そのものがないときは、曲ごとまとめて 1 つの要素にする。
// 素材バージョンは追記だけで id が内容を決めるので、ない id を足すだけで、上書きはしない。
// 取り込みで置き換えるファイルは、先に <ライブ>/.sync-backups/<日時>/ へ退避する。
// 出力の設定（ディスプレイ・音声の出力先・映像の補正・器具）は PC ごとに違うので、同期しない。

import { randomUUID } from "node:crypto";
import { copyFile, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { LATEST_VERSION, type AssetVersion, type Live, type LiveImageSlot, type PackageDiff, type PackageElement, type PackageSongDiff, type SetlistItem } from "@liveline/shared";
import { HttpError } from "./errors.ts";
import { assertUniqueItems, parseLedger, parseLive, parseProject, readLedgerFile, readProjectFile, UUID, type ProjectData } from "./records.ts";
import type { Storage } from "./storage.ts";
import { BROKEN_ZIP, indexZip, within, type ZipIndex } from "./zip.ts";

const KIND_LABEL: Record<AssetVersion["kind"], string> = { lyric: "リリックビデオ", motion: "モーション映像", lighting: "照明" };

const IMAGE_LABEL: Record<LiveImageSlot, string> = {
  standbyLyric: "開始前（リリック）",
  standbyMotion: "開始前（モーション）",
  endLyric: "終了後（リリック）",
  endMotion: "終了後（モーション）",
};

type DataGroup = "lyrics" | "video" | "lighting";
const DATA_LABEL: Record<DataGroup, string> = { lyrics: "歌詞・タイミング", video: "リリックビデオの設定", lighting: "照明の作業内容" };
// lyrics は、識別子・音源・ほかの 2 つを除いた残り全部。project.json に項目が増えても、取り込める
const NOT_LYRICS = new Set(["id", "schemaVersion", "audio", "video", "lighting"]);

const stable = (value: unknown): string =>
  JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v,
  );

const dataOf = (project: ProjectData, group: DataGroup): unknown =>
  group === "lyrics" ? Object.fromEntries(Object.entries(project).filter(([key]) => !NOT_LYRICS.has(key))) : (project[group] ?? null);

// local の group の部分だけを、incoming のものにした project
function withData(local: ProjectData, incoming: ProjectData, group: DataGroup): ProjectData {
  if (group === "lyrics") {
    const kept = Object.fromEntries(Object.entries(local).filter(([key]) => NOT_LYRICS.has(key)));
    return { ...kept, ...(dataOf(incoming, "lyrics") as object) } as ProjectData;
  }
  const { [group]: _replaced, ...rest } = local;
  return (incoming[group] === undefined ? rest : { ...rest, [group]: incoming[group] }) as ProjectData;
}

const mtimeOf = (file: string) => stat(file).then((s) => s.mtime.toISOString(), () => null);

// 取り込みの 1 手順。order の小さい順に実行する（曲を足す → 音源 → バージョン → 制作データ → 使うバージョン → ライブ全体）
type Context = {
  storage: Storage;
  liveId: string;
  zip: ZipIndex;
  incomingLive: Live;
  // 取り込みの途中で変えていく、いまのライブ。最後に 1 回だけ書く
  live: Live;
  // 置き換えるファイルを、書き換える前に退避する。ライブのフォルダからの相対パス
  backup(rel: string, mode?: "copy" | "move"): Promise<void>;
};
type Step = { order: number; run(ctx: Context): Promise<void> };

type Plan = { diff: PackageDiff; steps: Map<string, Step> };

function parseJson<T>(text: string, parse: (raw: unknown) => T): T {
  try {
    return parse(JSON.parse(text));
  } catch (e) {
    throw new HttpError(422, `${BROKEN_ZIP}（${(e as Error).message}）`);
  }
}

const sizeOf = (zip: ZipIndex, names: string[]) => names.reduce((sum, name) => sum + zip.entries.get(name)!.uncompressedSize, 0);

const modifiedAt = (zip: ZipIndex, name: string) => zip.entries.get(name)!.getLastModDate().toISOString();

async function readLocalProject(storage: Storage, liveId: string, songId: string): Promise<ProjectData | null> {
  try {
    return await storage.readProject(liveId, songId);
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) return null;
    throw e;
  }
}

const itemUsage = ({ lyricVersionId, motionVersionId, lightingVersionId, lyricOffsetMs, motionOffsetMs }: SetlistItem) => ({
  lyricVersionId,
  motionVersionId,
  lightingVersionId,
  lyricOffsetMs,
  motionOffsetMs,
});

// 違いを調べ、要素ごとの取り込み手順を作る。ここでは何も書き換えない
async function plan(storage: Storage, zip: ZipIndex): Promise<Plan> {
  const liveId = await liveIdOf(zip);
  const incomingLive = parseJson(await zip.readText("live.json"), (raw) => parseLive(raw, liveId));
  const localLive = await storage.readLive(liveId);
  const liveDir = storage.liveDir(liveId);
  const liveIncomingAt = modifiedAt(zip, "live.json");
  const liveLocalAt = await mtimeOf(path.join(liveDir, "live.json"));
  const steps = new Map<string, Step>();
  const newer = (incomingAt: string, localAt: string | null) => localAt === null || incomingAt > localAt;

  const add = (element: Omit<PackageElement, "suggested"> & { suggested?: boolean }, step: Step): PackageElement => {
    const full = { ...element, suggested: element.suggested ?? (element.state === "new" || newer(element.incomingAt, element.localAt)) };
    steps.set(element.key, step);
    return full;
  };

  const songs: PackageSongDiff[] = [];
  let unchangedSongs = 0;
  const songIds = zip
    .under("songs/")
    .map((name) => /^songs\/([^/]+)\/project\.json$/.exec(name)?.[1])
    .filter((id): id is string => id !== undefined && UUID.test(id));

  for (const songId of songIds) {
    const prefix = `songs/${songId}/`;
    const incoming = parseJson(await zip.readText(`${prefix}project.json`), (raw) => parseProject(raw, songId));
    const ledger = zip.has(`${prefix}versions.json`) ? parseJson(await zip.readText(`${prefix}versions.json`), parseLedger) : [];
    const projectAt = modifiedAt(zip, `${prefix}project.json`);
    const songDir = storage.songDir(liveId, songId);
    const local = await readLocalProject(storage, liveId, songId);
    const elements: PackageElement[] = [];

    if (!local) {
      const key = `song:${songId}:new`;
      elements.push(
        add(
          { key, label: "この曲を追加", state: "new", incomingAt: projectAt, localAt: null, bytes: sizeOf(zip, zip.under(prefix)) },
          {
            order: 0,
            async run(ctx) {
              for (const name of zip.under(prefix)) {
                const rel = name.slice(prefix.length);
                if (rel.startsWith("exports/")) continue;
                await ctx.zip.extract(name, within(songDir, rel));
              }
              try {
                await readProjectFile(path.join(songDir, "project.json"), songId);
                await readLedgerFile(path.join(songDir, "versions.json"));
              } catch (e) {
                await rm(songDir, { recursive: true, force: true });
                throw new HttpError(422, `${BROKEN_ZIP}（${(e as Error).message}）`);
              }
              const item = ctx.incomingLive.setlist.find((i) => i.songId === songId);
              const id = item && !ctx.live.setlist.some((i) => i.id === item.id) ? item.id : randomUUID();
              ctx.live.setlist.push({ lyricVersionId: null, motionVersionId: null, lightingVersionId: null, lyricOffsetMs: 0, motionOffsetMs: 0, ...item, id, songId });
            },
          },
        ),
      );
    } else {
      const localAt = (await mtimeOf(path.join(songDir, "project.json"))) as string;

      for (const group of ["lyrics", "video", "lighting"] as const) {
        if (stable(dataOf(incoming, group)) === stable(dataOf(local, group))) continue;
        elements.push(
          add(
            { key: `song:${songId}:data:${group}`, label: DATA_LABEL[group], state: "different", incomingAt: projectAt, localAt, bytes: 0 },
            {
              order: 3,
              async run(ctx) {
                const current = await ctx.storage.readProject(ctx.liveId, songId);
                await ctx.backup(`songs/${songId}/project.json`);
                await ctx.storage.writeJson(path.join(songDir, "project.json"), withData(current, incoming, group));
              },
            },
          ),
        );
      }

      const audio = incoming.audio;
      const audioName = audio && `${prefix}${audio.path}`;
      if (audio && audioName && zip.has(audioName) && audio.sha256 !== local.audio?.sha256) {
        const localAudioAt = local.audio ? await mtimeOf(path.join(songDir, local.audio.path)) : null;
        elements.push(
          add(
            {
              key: `song:${songId}:audio`,
              label: "音源",
              state: local.audio ? "different" : "new",
              detail: audio.originalName,
              incomingAt: modifiedAt(zip, audioName),
              localAt: localAudioAt,
              bytes: sizeOf(zip, [audioName]),
            },
            {
              order: 1,
              async run(ctx) {
                const current = await ctx.storage.readProject(ctx.liveId, songId);
                await ctx.backup(`songs/${songId}/project.json`);
                // 差し替え前の音源は、残さず退避する。素材バージョンは触らない
                const assets = path.join(songDir, "assets");
                for (const old of await readdir(assets).catch(() => [] as string[])) {
                  if (old.startsWith("audio.")) await ctx.backup(`songs/${songId}/assets/${old}`, "move");
                }
                await ctx.zip.extract(audioName, within(songDir, audio.path));
                await ctx.storage.writeJson(path.join(songDir, "project.json"), { ...current, audio });
              },
            },
          ),
        );
      }

      const localLedger = await storage.readVersions(liveId, songId);
      for (const version of ledger) {
        if (localLedger.some((v) => v.id === version.id)) continue;
        const files = zip.under(`${prefix}assets/versions/${version.id}/`);
        if (!zip.has(`${prefix}${version.file}`)) continue;
        elements.push(
          add(
            {
              key: `song:${songId}:version:${version.id}`,
              label: `${KIND_LABEL[version.kind]}「${version.name}」`,
              state: "new",
              incomingAt: version.createdAt,
              localAt: null,
              bytes: sizeOf(zip, files),
            },
            {
              order: 2,
              async run(ctx) {
                for (const name of files) await ctx.zip.extract(name, within(songDir, name.slice(prefix.length)));
                const current = await ctx.storage.readVersions(ctx.liveId, songId);
                await ctx.backup(`songs/${songId}/versions.json`);
                // 台帳の並びが新しさ（最新の選び方）を決めるので、登録日時の順に入れる
                const at = current.findLastIndex((v) => v.createdAt <= version.createdAt) + 1;
                await ctx.storage.writeJson(path.join(songDir, "versions.json"), [...current.slice(0, at), version, ...current.slice(at)]);
              },
            },
          ),
        );
      }

      const incomingItem = incomingLive.setlist.find((i) => i.songId === songId);
      const localItem = localLive.setlist.find((i) => i.songId === songId);
      if (incomingItem && localItem && stable(itemUsage(incomingItem)) !== stable(itemUsage(localItem))) {
        elements.push(
          add(
            { key: `song:${songId}:item`, label: "ライブで使うバージョン・オフセット", state: "different", incomingAt: liveIncomingAt, localAt: liveLocalAt, bytes: 0 },
            {
              order: 4,
              async run(ctx) {
                const item = ctx.live.setlist.find((i) => i.songId === songId);
                if (!item) return;
                // 選ぶバージョンが、この PC の台帳にあるときだけ切り替える
                const ledger = await ctx.storage.readVersions(ctx.liveId, songId);
                for (const id of [incomingItem.lyricVersionId, incomingItem.motionVersionId, incomingItem.lightingVersionId]) {
                  if (id !== null && id !== LATEST_VERSION && !ledger.some((v) => v.id === id)) {
                    throw new HttpError(422, `曲「${incoming.name}」で選ぶバージョンが、この PC にありません。そのバージョンも一緒に取り込んでください`);
                  }
                }
                Object.assign(item, itemUsage(incomingItem));
              },
            },
          ),
        );
      }
    }

    if (elements.length === 0) unchangedSongs++;
    else songs.push({ songId, name: incoming.name, elements });
  }

  const liveElements: PackageElement[] = [];

  if (stable({ transition: incomingLive.settings.transition, endFadeSec: incomingLive.settings.endFadeSec }) !== stable({ transition: localLive.settings.transition, endFadeSec: localLive.settings.endFadeSec })) {
    liveElements.push(
      add(
        { key: "live:settings", label: "曲間の切り替え・終了画像のフェード", state: "different", incomingAt: liveIncomingAt, localAt: liveLocalAt, bytes: 0 },
        {
          order: 5,
          async run(ctx) {
            const { transition, endFadeSec } = ctx.incomingLive.settings;
            ctx.live.settings = { ...ctx.live.settings, transition, endFadeSec };
          },
        },
      ),
    );
  }

  const changedImages = (Object.keys(incomingLive.settings.images) as LiveImageSlot[]).filter((slot) => {
    const name = incomingLive.settings.images[slot];
    return name !== null && name !== localLive.settings.images[slot] && zip.has(`images/${name}`);
  });
  if (changedImages.length > 0) {
    liveElements.push(
      add(
        {
          key: "live:images",
          label: "開始前・終了後の画像",
          state: "different",
          detail: changedImages.map((slot) => IMAGE_LABEL[slot]).join("、"),
          incomingAt: liveIncomingAt,
          localAt: liveLocalAt,
          bytes: sizeOf(zip, changedImages.map((slot) => `images/${incomingLive.settings.images[slot]}`)),
        },
        {
          order: 5,
          async run(ctx) {
            for (const slot of changedImages) {
              const name = ctx.incomingLive.settings.images[slot]!;
              await ctx.zip.extract(`images/${name}`, within(ctx.storage.liveImagesDir(ctx.liveId), name));
              ctx.live.settings = { ...ctx.live.settings, images: { ...ctx.live.settings.images, [slot]: name } };
            }
          },
        },
      ),
    );
  }

  const incomingOrder = incomingLive.setlist.map((i) => i.songId);
  const localOrder = localLive.setlist.map((i) => i.songId);
  if (incomingOrder.some((id) => zip.has(`songs/${id}/project.json`)) && stable(incomingOrder) !== stable(localOrder)) {
    const dropped = localLive.setlist.filter((i) => !incomingOrder.includes(i.songId));
    const names = await Promise.all(dropped.map(async (i) => (await readLocalProject(storage, liveId, i.songId))?.name ?? i.songId));
    liveElements.push(
      add(
        {
          key: "live:structure",
          label: "セットリストの構成（曲の並び）",
          state: "different",
          detail: dropped.length > 0 ? `セットリストから外れる曲: ${names.join("、")}` : undefined,
          incomingAt: liveIncomingAt,
          localAt: liveLocalAt,
          bytes: 0,
          // 曲が外れるときは、気づかずに外さないよう、最初は選ばない
          suggested: dropped.length === 0 && newer(liveIncomingAt, liveLocalAt),
        },
        {
          order: 6,
          async run(ctx) {
            // 曲そのものは消さない。外れた曲は、セットリスト外の曲として残る
            const known = new Map(ctx.live.setlist.map((i) => [i.songId, i]));
            ctx.live.setlist = incomingOrder.flatMap((id) => known.get(id) ?? []);
          },
        },
      ),
    );
  }

  return { diff: { liveId, name: incomingLive.name, live: liveElements, songs, unchangedSongs }, steps };
}

async function liveIdOf(zip: ZipIndex): Promise<string> {
  if (!zip.has("live.json")) throw new HttpError(422, BROKEN_ZIP);
  const { id } = parseJson(await zip.readText("live.json"), (raw) => raw as { id?: unknown });
  if (typeof id !== "string" || !UUID.test(id)) throw new HttpError(422, BROKEN_ZIP);
  return id;
}

/** zip といまのライブの違い。同じ内容の要素は含めない */
export async function inspectPackage(storage: Storage, file: string): Promise<PackageDiff> {
  const zip = await indexZip(file);
  try {
    return await storage.liveExclusive(await liveIdOf(zip), async () => (await plan(storage, zip)).diff);
  } finally {
    zip.close();
  }
}

/** keys の要素だけを取り込む。置き換えるファイルは、先に退避する。取り込んだ数と、退避先を返す */
export async function mergePackage(storage: Storage, file: string, keys: string[]): Promise<{ applied: number; backup: string | null }> {
  const zip = await indexZip(file);
  try {
    const liveId = await liveIdOf(zip);
    return await storage.liveExclusive(liveId, async () => {
      const { steps } = await plan(storage, zip);
      const chosen = [...new Set(keys)];
      const unknown = chosen.filter((key) => !steps.has(key));
      if (unknown.length > 0) throw new HttpError(422, "取り込めない要素が選ばれています。違いを調べ直してください");

      const liveDir = storage.liveDir(liveId);
      const backupDir = path.join(liveDir, ".sync-backups", new Date().toISOString().replace(/[:.]/g, "-"));
      const backedUp = new Set<string>();
      const live = await storage.readLive(liveId);
      const ctx: Context = {
        storage,
        liveId,
        zip,
        incomingLive: parseJson(await zip.readText("live.json"), (raw) => parseLive(raw, liveId)),
        live: structuredClone(live),
        async backup(rel, mode = "copy") {
          const from = path.join(liveDir, rel);
          if (backedUp.has(rel) || !(await stat(from).then(() => true, () => false))) return;
          backedUp.add(rel);
          const to = path.join(backupDir, rel);
          await mkdir(path.dirname(to), { recursive: true });
          if (mode === "move") await rename(from, to);
          else await copyFile(from, to);
        },
      };

      for (const key of chosen.sort((a, b) => steps.get(a)!.order - steps.get(b)!.order)) await steps.get(key)!.run(ctx);

      assertUniqueItems(ctx.live.setlist);
      await ctx.backup("live.json");
      await storage.writeJson(path.join(liveDir, "live.json"), ctx.live);
      return { applied: chosen.length, backup: backedUp.size > 0 ? backupDir : null };
    });
  } finally {
    zip.close();
  }
}
