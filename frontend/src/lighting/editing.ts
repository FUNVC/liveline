// 演出データの編集で使う、状態を持たない計算。

import { LIGHTING_SCHEMA_VERSION, type Effect, type LightingData } from "@textalive/shared";

const BEATS_PER_BAR = 4;

/** 拍を検出した直後の演出データ。すべて消灯で、先頭の拍を小節の 1 拍目にする */
export function emptyLightingData(audioSha256: string, beats: number[]): LightingData {
  return {
    schemaVersion: LIGHTING_SCHEMA_VERSION,
    audioSha256,
    beats,
    beatsPerBar: BEATS_PER_BAR,
    firstBarBeat: 0,
    steps: beats.map(() => null),
  };
}

/** from〜to の拍（どちらが先でもよい）を value にした新しい配列。範囲外の拍は無視する */
export function paintRange(steps: readonly (Effect | null)[], from: number, to: number, value: Effect | null): (Effect | null)[] {
  const start = Math.min(from, to);
  const end = Math.max(from, to);
  return steps.map((step, i) => (i >= start && i <= end ? value : step));
}

/** 拍 index の小節番号（1 から）と小節内の拍（0 から）。小節の 1 拍目より前は null */
export function barPosition(index: number, firstBarBeat: number, beatsPerBar: number): { bar: number; beat: number } | null {
  if (index < firstBarBeat) return null;
  const offset = index - firstBarBeat;
  return { bar: Math.floor(offset / beatsPerBar) + 1, beat: offset % beatsPerBar };
}
