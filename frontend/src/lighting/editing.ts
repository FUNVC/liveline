// 演出データの編集で使う、状態を持たない計算。

import { CELLS_PER_BEAT, LIGHTING_SCHEMA_VERSION, type Effect, type LightGroup, type LightingData, type MovingEffect } from "@liveline/shared";
import { sameEffect } from "./track";

type Lanes = LightingData["lanes"]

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
    lanes: emptyLanes(beats.length * CELLS_PER_BEAT),
  };
}

export const emptyLanes = (length: number): Lanes => ({
  parLight: Array(length).fill(null),
  panelFx: Array(length).fill(null),
  starLed: Array(length).fill(null),
  movingLed: Array(length).fill(null),
});

/** どれかのレーンに演出が入っているか */
export const hasEffects = (data: LightingData) => Object.values(data.lanes).some((lane) => lane.some(Boolean));

/** group のレーンだけを steps に差し替えた、新しい lanes */
export const withLane = (lanes: Lanes, group: LightGroup, steps: (Effect | null)[]): Lanes => ({ ...lanes, [group]: steps }) as Lanes;

/** 色切り替えリズムを持つ前の演出（v6 以前） */
type PreRhythmEffect = Omit<Effect, "colorRhythm">;
type PreRhythmMovingEffect = PreRhythmEffect & Pick<MovingEffect, "motion" | "pan" | "tilt" | "range">;

/** 追加パルスを持つ前の演出（v5 以前） */
type PrePulseEffect = Omit<PreRhythmEffect, "pulseOn" | "pulseSpeed">;
type PrePulseMovingEffect = PrePulseEffect & Pick<MovingEffect, "motion" | "pan" | "tilt" | "range">;

type LightingLanes<E, M = E> = { parLight: (E | null)[]; panelFx: (E | null)[]; starLed: (E | null)[]; movingLed: (M | null)[] };
type LightingHeader = Omit<LightingData, "schemaVersion" | "lanes">;

type LegacyPattern = "solid" | "flash" | "pulse" | "alternate" | "sparkle" | "chase" | "fill" | "wave";

/** 明るさの変わり方とライトの選ばれ方に分ける前の演出（v3 以前） */
type LegacyEffect = Omit<PrePulseEffect, "envelope" | "select" | "color2" | "palette"> & { pattern: LegacyPattern; palette: "single" | "rainbow" };
type LegacyMovingEffect = LegacyEffect & Pick<MovingEffect, "motion" | "pan" | "tilt" | "range">;

// 以前の光り方を、新しい 2 つの軸に分ける。ウェーブは、ずらして流れる × ゆっくり（山の位置が半周期ずれる）
const LEGACY_PATTERNS: Record<LegacyPattern, Pick<Effect, "envelope" | "select">> = {
  solid: { envelope: "hold", select: "all" },
  flash: { envelope: "flash", select: "all" },
  pulse: { envelope: "pulse", select: "all" },
  alternate: { envelope: "hold", select: "alternate" },
  sparkle: { envelope: "hold", select: "random" },
  chase: { envelope: "hold", select: "chase" },
  fill: { envelope: "hold", select: "fill" },
  wave: { envelope: "smooth", select: "flow" },
};

function upgradeEffect<E extends LegacyEffect>({ pattern, ...rest }: E): Omit<E, "pattern"> & Pick<Effect, "envelope" | "select" | "color2"> {
  return { ...rest, ...LEGACY_PATTERNS[pattern], color2: rest.color };
}

/** 拍ごとの演出を 1 本だけ持っていた、v3 より前の演出データ */
export type LightingDataV2 = LightingHeader & { schemaVersion: 2; steps: (LegacyEffect | null)[] };

/** 演出が明るさの変わり方とライトの選ばれ方に分かれる前の演出データ */
export type LightingDataV3 = LightingHeader & { schemaVersion: 3; lanes: LightingLanes<LegacyEffect, LegacyMovingEffect> };

/** レーンが拍ごとに演出を持っていた、v5 より前の演出データ */
export type LightingDataV4 = LightingHeader & { schemaVersion: 4; lanes: LightingLanes<PrePulseEffect, PrePulseMovingEffect> };

/** 追加パルスを持つ前の演出データ */
export type LightingDataV5 = LightingHeader & { schemaVersion: 5; lanes: LightingLanes<PrePulseEffect, PrePulseMovingEffect> };

/** 色切り替えリズムを持つ前の演出データ */
export type LightingDataV6 = LightingHeader & { schemaVersion: 6; lanes: LightingLanes<PreRhythmEffect, PreRhythmMovingEffect> };

/** 保存されている演出データ。古い形のものもある */
export type StoredLightingData = LightingData | LightingDataV6 | LightingDataV5 | LightingDataV4 | LightingDataV3 | LightingDataV2;

const upgradeSteps = <E extends LegacyEffect>(steps: (E | null)[]) => steps.map((step) => step && upgradeEffect(step));

const toV4 = (value: LightingDataV3 | LightingDataV2): LightingDataV4 => {
  // v2 の steps は LEDパーライトのレーンに入れ、ほかのレーンは消灯にする
  if (value.schemaVersion === 2) {
    const { steps, ...rest } = value;
    return { ...rest, schemaVersion: 4, lanes: { ...emptyLanes(steps.length), parLight: upgradeSteps(steps) } };
  }
  const { lanes, ...rest } = value;
  return {
    ...rest,
    schemaVersion: 4,
    lanes: {
      parLight: upgradeSteps(lanes.parLight),
      panelFx: upgradeSteps(lanes.panelFx),
      starLed: upgradeSteps(lanes.starLed),
      movingLed: upgradeSteps(lanes.movingLed),
    },
  };
};

// 拍ごとの演出を、拍を分けたマスの数だけ並べ直す
export const splitBeats = <E>(steps: (E | null)[]) => steps.flatMap((step) => Array<E | null>(CELLS_PER_BEAT).fill(step));

// 追加パルスと色切り替えリズムは、切った状態で足す
const withPulse = <E extends PrePulseEffect>(steps: (E | null)[]) => steps.map((step) => step && { ...step, pulseOn: false, pulseSpeed: 4 });
const withRhythm = <E extends PreRhythmEffect>(steps: (E | null)[]) => steps.map((step) => step && { ...step, colorRhythm: 0 });

/** 古い形の演出データを、いまの形にする。いまの形はそのまま返す */
export function upgradeLighting(value: StoredLightingData): LightingData {
  if (value.schemaVersion === LIGHTING_SCHEMA_VERSION) return value;
  const old = value.schemaVersion === 2 || value.schemaVersion === 3 ? toV4(value) : value;
  const { lanes, schemaVersion, ...header } = old;
  const cells = schemaVersion === 4 ? { parLight: splitBeats(lanes.parLight), panelFx: splitBeats(lanes.panelFx), starLed: splitBeats(lanes.starLed), movingLed: splitBeats(lanes.movingLed) } : lanes;
  // v6 は追加パルスを持っているので、足さない
  const upgradeLane = <E extends PrePulseEffect>(steps: (E | PreRhythmEffect | null)[]) =>
    withRhythm(schemaVersion === 6 ? (steps as PreRhythmEffect[]) : withPulse(steps as E[]));
  return {
    ...header,
    schemaVersion: LIGHTING_SCHEMA_VERSION,
    lanes: { parLight: upgradeLane(cells.parLight), panelFx: upgradeLane(cells.panelFx), starLed: upgradeLane(cells.starLed), movingLed: upgradeLane(cells.movingLed) },
  } as LightingData;
}

/** from〜to のマス（どちらが先でもよい）を value にした新しい配列。範囲外のマスは無視する */
export function paintRange<E>(steps: readonly (E | null)[], from: number, to: number, value: E | null): (E | null)[] {
  const start = Math.min(from, to);
  const end = Math.max(from, to);
  return steps.map((step, i) => (i >= start && i <= end ? value : step));
}

/** 拍の間隔から求めた平均 BPM。拍が 2 つに満たなければ null */
export function averageBpm(beats: number[]): number | null {
  return beats.length > 1 ? (60 * (beats.length - 1)) / (beats[beats.length - 1] - beats[0]) : null;
}

/**
 * マス start から、length マスぶんのブロックを置いた新しい配列。右が埋まっているか配列の端に着いたら、そこまでの長さにする。
 * start のマスがすでに埋まっているときは、置けないので null
 */
export function placeBlock<E>(steps: readonly (E | null)[], start: number, length: number, effect: E): (E | null)[] | null {
  if (steps[start] !== null) return null;
  let end = start;
  while (end - start + 1 < length && end < steps.length - 1 && steps[end + 1] === null) end++;
  return paintRange(steps, start, end, effect);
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

/** 時刻 sec を含むマスの番号。拍を CELLS_PER_BEAT 等分したマスで数える */
export function cellIndexAt(beats: readonly number[], sec: number): number {
  const beat = beatIndexAt(beats, sec);
  if (beats.length === 0) return 0;
  const length = beatEndSec(beats, beat) - beats[beat];
  const inBeat = length > 0 ? Math.min(CELLS_PER_BEAT - 1, Math.max(0, Math.floor(((sec - beats[beat]) / length) * CELLS_PER_BEAT))) : 0;
  return beat * CELLS_PER_BEAT + inBeat;
}

/** マス cell が始まる時刻（秒）と、終わる時刻（秒） */
export function cellSpanSec(beats: readonly number[], cell: number): [start: number, end: number] {
  const beat = Math.floor(cell / CELLS_PER_BEAT);
  const length = (beatEndSec(beats, beat) - beats[beat]) / CELLS_PER_BEAT;
  const start = beats[beat] + (cell % CELLS_PER_BEAT) * length;
  return [start, start + length];
}

export type LightingBlock<E extends Effect = Effect> = { from: number; to: number; effect: E };

/** 同じ動作が続くマスの範囲（to を含む）。消灯のマスは含めない */
export function lightingBlocks<E extends Effect>(steps: readonly (E | null)[], same: (a: E | null, b: E | null) => boolean = sameEffect): LightingBlock<E>[] {
  const blocks: LightingBlock<E>[] = [];
  steps.forEach((effect, i) => {
    if (!effect) return;
    const last = blocks[blocks.length - 1];
    if (last && last.to === i - 1 && same(last.effect, effect)) last.to = i;
    else blocks.push({ from: i, to: i, effect });
  });
  return blocks;
}

/**
 * ブロックの端をマス cell まで動かした新しい配列。縮めたマスは消灯になり、伸ばしたマスはブロックの動作になる。
 * 隣のブロックには食い込まない。反対側の端は越えられず、ブロックは 1 マスより短くならない
 */
export function resizeBlock<E extends Effect>(steps: readonly (E | null)[], block: LightingBlock<E>, edge: "start" | "end", cell: number): (E | null)[] {
  let from = block.from;
  let to = block.to;
  if (edge === "start") {
    let limit = block.from;
    while (limit > 0 && steps[limit - 1] === null) limit--;
    from = Math.min(Math.max(cell, limit), block.to);
  } else {
    let limit = block.to;
    while (limit < steps.length - 1 && steps[limit + 1] === null) limit++;
    to = Math.max(Math.min(cell, limit), block.from);
  }
  return steps.map((step, i) => {
    if (i >= from && i <= to) return block.effect;
    if (i >= block.from && i <= block.to) return null;
    return step;
  });
}

/** ブロックを delta マス動かそうとしたときに、実際に動かせるマス数。隣のブロックと配列の端は越えられない */
export function movableBeats<E extends Effect>(steps: readonly (E | null)[], block: LightingBlock<E>, delta: number): number {
  let lo = block.from;
  while (lo > 0 && steps[lo - 1] === null) lo--;
  let hi = block.to;
  while (hi < steps.length - 1 && steps[hi + 1] === null) hi++;
  return Math.min(Math.max(delta, lo - block.from), hi - block.to);
}

/** ブロックを d マス動かした新しい配列。d は movableBeats の範囲内 */
export function moveBlock<E extends Effect>(steps: readonly (E | null)[], block: LightingBlock<E>, d: number): (E | null)[] {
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
    lanes: {
      parLight: data.lanes.parLight.slice(dropped * CELLS_PER_BEAT),
      panelFx: data.lanes.panelFx.slice(dropped * CELLS_PER_BEAT),
      starLed: data.lanes.starLed.slice(dropped * CELLS_PER_BEAT),
      movingLed: data.lanes.movingLed.slice(dropped * CELLS_PER_BEAT),
    },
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
