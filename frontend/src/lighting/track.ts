// 曲の演出データ（LightingData）から、再生位置の演出を引く。
// 位置だけから値が決まるので、一時停止・シーク・曲切り替えでは、位置を変えれば状態が戻る。

import { CELLS_PER_BEAT, type Effect, type LightGroup, type LightingData, type MovingEffect } from "@liveline/shared";
import { createMovingPath, type MovingPath } from "./moving";
import { GROUP_SIZE } from "./rig";

export type TrackHit<E extends Effect = Effect> = {
  effect: E;
  // 演出が始まってからの小節数（小数）。ブロック（同じ動作が続く範囲）の最初の拍から数える。
  // 演出の速さが「1 小節あたりの回数」なので、演出にはこの単位で時間を渡す
  bars: number;
};

export type Track<E extends Effect = Effect> = { at(posSec: number): TrackHit<E> | null };

export const sameEffect = (a: Effect | null, b: Effect | null) =>
  a === b ||
  (a !== null && b !== null && a.envelope === b.envelope && a.select === b.select &&
    a.direction === b.direction &&
    a.palette === b.palette &&
    a.speed === b.speed && a.brightness === b.brightness && a.color.every((v, i) => v === b.color[i]) && a.color2.every((v, i) => v === b.color2[i]) && a.colorRhythm === b.colorRhythm && a.pulseOn === b.pulseOn && a.pulseSpeed === b.pulseSpeed);

export const sameMovingEffect = (a: MovingEffect | null, b: MovingEffect | null) =>
  a === b || (a !== null && b !== null && sameEffect(a, b) && a.motion === b.motion && a.pan === b.pan && a.tilt === b.tilt && a.range === b.range);

/** group のレーンで、同じ動作が続くかを比べる関数 */
export const sameEffectFor = (group: LightGroup): ((a: Effect | null, b: Effect | null) => boolean) =>
  group === "movingLed" ? (a, b) => sameMovingEffect(a as MovingEffect | null, b as MovingEffect | null) : sameEffect;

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

/** 1 本のレーン（マスごとの演出）を引けるようにする。same は、同じ動作が続くかの比較 */
export function compileTrack<E extends Effect>(
  { beats, steps, beatsPerBar }: { beats: number[]; steps: (E | null)[]; beatsPerBar: number },
  same: (a: E | null, b: E | null) => boolean = sameEffect,
): Track<E> {
  // 各マスが属するブロックの最初のマス
  const blockStart: number[] = [];
  steps.forEach((step, i) => blockStart.push(i > 0 && same(step, steps[i - 1]) ? blockStart[i - 1] : i));
  return {
    at(posSec) {
      const position = beatPosition(beats, posSec);
      if (position === null) return null;
      const cellPosition = position * CELLS_PER_BEAT;
      const index = Math.floor(cellPosition);
      const effect = steps[index];
      return effect ? { effect, bars: (cellPosition - blockStart[index]) / (beatsPerBar * CELLS_PER_BEAT) } : null;
    },
  };
}

export type Tracks = { parLight: Track; panelFx: Track; starLed: Track; movingLed: Track<MovingEffect>; movingPath: MovingPath };

/** グループごとのレーンを、それぞれ引けるようにする */
export function compileLanes({ beats, beatsPerBar, lanes }: Pick<LightingData, "beats" | "beatsPerBar" | "lanes">): Tracks {
  const movingLed = compileTrack({ beats, beatsPerBar, steps: lanes.movingLed }, sameMovingEffect);
  return {
    parLight: compileTrack({ beats, beatsPerBar, steps: lanes.parLight }),
    panelFx: compileTrack({ beats, beatsPerBar, steps: lanes.panelFx }),
    starLed: compileTrack({ beats, beatsPerBar, steps: lanes.starLed }),
    movingLed,
    movingPath: createMovingPath(movingLed, GROUP_SIZE.movingLed),
  };
}
