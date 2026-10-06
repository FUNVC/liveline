// 曲の演出データ（LightingData）から、再生位置の演出を引く。
// 位置だけから値が決まるので、一時停止・シーク・曲切り替えでは、位置を変えれば状態が戻る。

import type { Effect, LightingData } from "@textalive/shared";

export type TrackHit = {
  effect: Effect;
  // 演出が始まってからの小節数（小数）。ブロック（同じ動作が続く範囲）の最初の拍から数える。
  // 演出の速さが「1 小節あたりの回数」なので、演出にはこの単位で時間を渡す
  bars: number;
};

export type Track = { at(posSec: number): TrackHit | null };

export const sameEffect = (a: Effect | null, b: Effect | null) =>
  a === b ||
  (a !== null && b !== null && a.pattern === b.pattern &&
    a.direction === b.direction &&
    a.palette === b.palette &&
    a.speed === b.speed && a.brightness === b.brightness && a.color.every((v, i) => v === b.color[i]));

/**
 * 再生位置を「拍の位置」（小数）にする。i + 0.5 は i 番目の拍と次の拍の真ん中。
 * 最初の拍より前と、最後の拍の長さ（直前の拍の間隔と同じとみなす）を過ぎた後は null
 */
export function beatPosition(beats: readonly number[], posSec: number): number | null {
  const n = beats.length;
  if (n < 2 || posSec < beats[0]) return null;
  const lastLength = beats[n - 1] - beats[n - 2];
  if (posSec >= beats[n - 1] + lastLength) return null;
  // beats[i] <= posSec を満たす最大の i
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (beats[mid] <= posSec) lo = mid;
    else hi = mid - 1;
  }
  const length = lo === n - 1 ? lastLength : beats[lo + 1] - beats[lo];
  return lo + (posSec - beats[lo]) / length;
}

export function compileTrack({ beats, steps, beatsPerBar }: Pick<LightingData, "beats" | "steps" | "beatsPerBar">): Track {
  // 各拍が属するブロックの最初の拍
  const blockStart: number[] = [];
  steps.forEach((step, i) => blockStart.push(i > 0 && sameEffect(step, steps[i - 1]) ? blockStart[i - 1] : i));
  return {
    at(posSec) {
      const position = beatPosition(beats, posSec);
      if (position === null) return null;
      const index = Math.floor(position);
      const effect = steps[index];
      return effect ? { effect, bars: (position - blockStart[index]) / beatsPerBar } : null;
    },
  };
}
