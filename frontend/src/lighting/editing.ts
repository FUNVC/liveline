// 演出データの編集で使う、状態を持たない計算。

import { LIGHTING_SCHEMA_VERSION, type Effect, type LightingData } from "@textalive/shared";
import { sameEffect } from "./track";

const BEATS_PER_BAR = 4;

/** 拍を検出した直後の演出データ。すべて消灯で、先頭の拍を小節の 1 拍目にする */
export function emptyLightingData(audioSha256: string, beats: number[], bpm: number | null): LightingData {
  return {
    schemaVersion: LIGHTING_SCHEMA_VERSION,
    audioSha256,
    bpm,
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

/** 拍の間隔から求めた平均 BPM。拍が 2 つに満たなければ null */
export function averageBpm(beats: number[]): number | null {
  return beats.length > 1 ? (60 * (beats.length - 1)) / (beats[beats.length - 1] - beats[0]) : null;
}

/** 拍 beat を、anchor の拍から消灯の拍だけをたどって行ける範囲に収める。既存のブロックの上は塗れないようにするのに使う */
export function clampToEmpty(steps: readonly (Effect | null)[], anchor: number, beat: number): number {
  let lo = anchor;
  while (lo > 0 && steps[lo - 1] === null) lo--;
  let hi = anchor;
  while (hi < steps.length - 1 && steps[hi + 1] === null) hi++;
  return Math.min(Math.max(beat, lo), hi);
}

/** 拍 index の小節番号（1 から）と小節内の拍（0 から）。小節の 1 拍目より前は null */
export function barPosition(index: number, firstBarBeat: number, beatsPerBar: number): { bar: number; beat: number } | null {
  if (index < firstBarBeat) return null;
  const offset = index - firstBarBeat;
  return { bar: Math.floor(offset / beatsPerBar) + 1, beat: offset % beatsPerBar };
}

/** 時刻 sec を含む拍の番号。最初の拍より前は 0、最後の拍より後は最後の拍にする */
export function beatIndexAt(beats: readonly number[], sec: number): number {
  let lo = 0;
  let hi = beats.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (beats[mid] <= sec) lo = mid;
    else hi = mid - 1;
  }
  return Math.max(0, lo);
}

/** 拍 index が終わる時刻（秒）。最後の拍は、直前の拍と同じ長さとみなす */
export function beatEndSec(beats: readonly number[], index: number): number {
  if (index + 1 < beats.length) return beats[index + 1];
  return beats[index] + (index > 0 ? beats[index] - beats[index - 1] : 0);
}

export type LightingBlock = { from: number; to: number; effect: Effect };

/** 同じ動作が続く拍の範囲（to を含む）。消灯の拍は含めない */
export function lightingBlocks(steps: readonly (Effect | null)[]): LightingBlock[] {
  const blocks: LightingBlock[] = [];
  steps.forEach((effect, i) => {
    if (!effect) return;
    const last = blocks[blocks.length - 1];
    if (last && last.to === i - 1 && sameEffect(last.effect, effect)) last.to = i;
    else blocks.push({ from: i, to: i, effect });
  });
  return blocks;
}

/**
 * ブロックの端を拍 beat まで動かした新しい配列。縮めた拍は消灯になり、伸ばした拍はブロックの動作になる。
 * 隣のブロックには食い込まない。反対側の端は越えられず、ブロックは 1 拍より短くならない
 */
export function resizeBlock(steps: readonly (Effect | null)[], block: LightingBlock, edge: "start" | "end", beat: number): (Effect | null)[] {
  let from = block.from;
  let to = block.to;
  if (edge === "start") {
    let limit = block.from;
    while (limit > 0 && steps[limit - 1] === null) limit--;
    from = Math.min(Math.max(beat, limit), block.to);
  } else {
    let limit = block.to;
    while (limit < steps.length - 1 && steps[limit + 1] === null) limit++;
    to = Math.max(Math.min(beat, limit), block.from);
  }
  return steps.map((step, i) => {
    if (i >= from && i <= to) return block.effect;
    if (i >= block.from && i <= block.to) return null;
    return step;
  });
}

/** ブロックを delta 拍動かそうとしたときに、実際に動かせる拍数。隣のブロックと配列の端は越えられない */
export function movableBeats(steps: readonly (Effect | null)[], block: LightingBlock, delta: number): number {
  let lo = block.from;
  while (lo > 0 && steps[lo - 1] === null) lo--;
  let hi = block.to;
  while (hi < steps.length - 1 && steps[hi + 1] === null) hi++;
  return Math.min(Math.max(delta, lo - block.from), hi - block.to);
}

/** ブロックを d 拍動かした新しい配列。d は movableBeats の範囲内 */
export function moveBlock(steps: readonly (Effect | null)[], block: LightingBlock, d: number): (Effect | null)[] {
  return steps.map((step, i) => {
    if (i >= block.from + d && i <= block.to + d) return block.effect;
    if (i >= block.from && i <= block.to) return null;
    return step;
  });
}

/**
 * すべての拍を deltaSec だけずらす（プラスで後ろへ）。0 秒より前に出る拍は、その拍の動作ごと捨てる。
 * 小節の 1 拍目は同じ拍のまま保つ。捨てた拍がそれより前なら、番号が詰まるので追従する
 */
export function shiftBeats(data: LightingData, deltaSec: number): LightingData {
  const shifted = data.beats.map((t) => Math.round((t + deltaSec) * 1000) / 1000);
  const dropped = shifted.filter((t) => t < 0).length;
  return {
    ...data,
    beats: shifted.slice(dropped),
    steps: data.steps.slice(dropped),
    firstBarBeat: Math.max(0, data.firstBarBeat - dropped),
  };
}

/**
 * timeSec にいちばん近い拍（同じ近さなら前）を小節の 1 拍目にして、その拍を timeSec に合わせる（ほかの拍も同じだけ動く）。
 * 再生位置が実際の小節の頭のとき、その拍が白い線でも黄色い線になる
 */
export function alignBarHead(data: LightingData, timeSec: number): LightingData {
  const { beats, beatsPerBar } = data;
  let head = 0;
  beats.forEach((t, i) => {
    if (Math.abs(t - timeSec) < Math.abs(beats[head] - timeSec)) head = i;
  });
  return shiftBeats({ ...data, firstBarBeat: head % beatsPerBar }, timeSec - beats[head]);
}
