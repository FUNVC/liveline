// ライブの再生画面（タイムライン・プレビュー）が曲ごとに使うデータ。歌詞のフレーズと、選んだ照明の演出データ

import type { LightingData } from "@liveline/shared";
import { useEffect, useMemo, useState } from "react";
import { emptyLightingData, upgradeLighting, type LightingDataV2 } from "../lighting/editing";
import { compileLanes, type Tracks } from "../lighting/track";
import { api } from "../shared/api";
import type { Lyrics, Timing } from "../shared/model";
import { notifyError } from "../shared/notify";
import { rangeSpan, units } from "../timing/edit";
import type { Plan } from "./timeline";

export type PhraseBlock = { text: string; startMs: number; endMs: number; sung: boolean };

/** 確定値のあるフレーズだけを、タイムラインに出すブロックにする。歌詞やタイミングがなければ空 */
export function phraseBlocks(lyrics: Lyrics | undefined, confirmed: Timing[] | undefined): PhraseBlock[] {
  if (!lyrics || !confirmed) return [];
  return units(lyrics).map((p, i) => {
    const [startMs, endMs] = rangeSpan(confirmed, p.range);
    const phrase = lyrics.phrases[i];
    return { text: phrase.words.flatMap((w) => w.chars).join(""), startMs, endMs, sung: phrase.sung };
  });
}

export type SongData = { phrases: PhraseBlock[]; lighting: LightingData | null; tracks: Tracks };

// 照明を選んでいない曲（または読み込めない曲）に使う、すべて消灯の演出
const NO_LIGHTING = emptyLightingData("", [], null);
const NO_TRACKS = compileLanes(NO_LIGHTING);

/** 計画の曲ごとに、itemId をキーにしたデータ。読み込みが終わるまでは歌詞なし・消灯 */
export function useSongData(liveId: string | null, plan: Plan): ReadonlyMap<string, SongData> {
  const [phrases, setPhrases] = useState<ReadonlyMap<string, PhraseBlock[]>>(new Map());
  const [lightings, setLightings] = useState<ReadonlyMap<string, LightingData>>(new Map());
  const songKey = plan.songs.map((s) => s.songId).join();
  const lightingKey = plan.songs.map((s) => s.lightingUrl).join();

  useEffect(() => {
    if (!liveId) return;
    let cancelled = false;
    for (const songId of new Set(plan.songs.map((s) => s.songId))) {
      api
        .getProject(liveId, songId)
        .then((p) => !cancelled && setPhrases((all) => new Map(all).set(songId, phraseBlocks(p.lyrics, p.timings?.confirmed))))
        .catch(notifyError);
    }
    return () => {
      cancelled = true;
    };
  }, [liveId, songKey]);

  useEffect(() => {
    let cancelled = false;
    // URL にバージョンの id が入っていて内容は変わらないので、URL をキーにする
    for (const url of new Set(plan.songs.map((s) => s.lightingUrl).filter((u) => u !== ""))) {
      fetch(url)
        .then((res) => (res.ok ? (res.json() as Promise<LightingData | LightingDataV2>) : Promise.reject(new Error(`照明を読み込めません（${res.status}）`))))
        .then((data) => !cancelled && setLightings((all) => new Map(all).set(url, upgradeLighting(data))))
        .catch(notifyError);
    }
    return () => {
      cancelled = true;
    };
  }, [lightingKey]);

  const tracksByUrl = useMemo(() => new Map([...lightings].map(([url, data]) => [url, compileLanes(data)])), [lightings]);

  return useMemo(
    () =>
      new Map(
        plan.songs.map((song) => {
          const lighting = lightings.get(song.lightingUrl) ?? null;
          return [song.itemId, { phrases: phrases.get(song.songId) ?? [], lighting, tracks: tracksByUrl.get(song.lightingUrl) ?? NO_TRACKS }];
        }),
      ),
    [plan, phrases, lightings, tracksByUrl],
  );
}
