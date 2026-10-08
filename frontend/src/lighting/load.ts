// 選んだバージョンの照明の演出データを読み込み、再生位置から引ける形にする。
// 操作画面のタイムライン・DMX・出力ウィンドウ・事前チェックが、同じ手順と同じ失敗の判定を使う

import type { LightingData } from "@liveline/shared";
import { upgradeLighting, type LightingDataV2 } from "./editing";
import { compileLanes, type Tracks } from "./track";

export type LoadedLighting = { data: LightingData; tracks: Tracks };

// URL にバージョンの id が入っていて内容は変わらないので、URL ごとに使い回す
const loading = new Map<string, Promise<LoadedLighting>>();
const loaded = new Map<string, LoadedLighting>();

/** url の演出データを読み込む。失敗したものは残さず、次に呼んだときに読み込み直す */
export function loadLighting(url: string): Promise<LoadedLighting> {
  let promise = loading.get(url);
  if (!promise) {
    promise = fetch(url)
      .then((res) => (res.ok ? (res.json() as Promise<LightingData | LightingDataV2>) : Promise.reject(new Error(`照明を読み込めません（${res.status}）`))))
      .then((raw) => {
        const data = upgradeLighting(raw);
        const result = { data, tracks: compileLanes(data) };
        loaded.set(url, result);
        return result;
      });
    promise.catch(() => loading.delete(url));
    loading.set(url, promise);
  }
  return promise;
}

/** 読み込み済みなら、その演出データ。描画のたびに引くために、待たずに返す */
export const loadedLighting = (url: string): LoadedLighting | undefined => loaded.get(url);
