// 器具 1 台ぶんの色を、時刻 t と器具の位置 i から返す純関数。
// CH1〜4（明るさ・R・G・B）だけで表せるので、CH5 以降の挙動が違う器具でも共通で動く。
// 演出は「光り方 × 向き × 色の付け方」の組み合わせで作る。光り方を 1 つ足せば、すべての向きと色の付け方で使える。
// speed は「渡す時刻 t の単位あたりの周期の数」。

import type { Direction, Effect, Palette, Pattern, Rgb } from "@textalive/shared";

type PatternDef = {
  label: string;
  // 器具の並びに沿って動くか。動かない光り方では、向きは色の並び（カラフルのとき）にだけ効く
  directional: boolean;
  /**
   * 器具の明るさ（0〜1）。phase は始まりからの周期の数（小数）。
   * k は向きに沿った器具の順番（0 から）、m はその順番の数。外向き・内向きは左右の 2 台が同じ順番になる
   */
  level(phase: number, k: number, m: number, i: number): number;
  // 明るさが切り替わる最短の間隔を、周期に対する割合で返す。フェードの時間より短いと、切り替わりがぼやける
  shortestStep(m: number): number | null;
};

const frac = (x: number) => x - Math.floor(x);

// 周期ごとに変わる 0〜1 の疑似乱数。同じ時刻なら同じ値になり、シークしても同じ光り方に戻る
const random = (step: number, i: number) => frac(Math.sin(step * 12.9898 + i * 78.233) * 43758.5453);

// ランダムで点く器具の割合
const SPARKLE_RATE = 0.4;

export const PATTERN_DEFS: Record<Pattern, PatternDef> = {
  solid: { label: "点灯", directional: false, level: () => 1, shortestStep: () => null },
  flash: { label: "点滅", directional: false, level: (phase) => (frac(phase) < 0.5 ? 1 : 0), shortestStep: () => 0.5 },
  // 周期の頭でパッと点き、周期の終わりに向けて暗くなる。速さ 1 を 1 小節に置くと、サビ前の 1 発になる
  pulse: { label: "パルス", directional: false, level: (phase) => (1 - frac(phase)) ** 2, shortestStep: () => 1 },
  alternate: { label: "交互", directional: false, level: (phase, _k, _m, i) => ((i + Math.floor(phase * 2)) % 2 === 0 ? 1 : 0), shortestStep: () => 0.5 },
  sparkle: { label: "ランダム", directional: false, level: (phase, _k, _m, i) => (random(Math.floor(phase), i) < SPARKLE_RATE ? 1 : 0), shortestStep: () => 1 },
  // 1 台ずつ点いて移る。尾は器具のフェードが作るので、明るさは 0 か 1 だけにする
  chase: { label: "チェイス", directional: true, level: (phase, k, m) => (k === Math.floor(frac(phase) * m) ? 1 : 0), shortestStep: (m) => 1 / m },
  // 1 台ずつ点けていき、全部点いたら消して最初から
  fill: { label: "順に点灯", directional: true, level: (phase, k, m) => (k <= Math.floor(frac(phase) * m) ? 1 : 0), shortestStep: (m) => 1 / m },
  wave: { label: "ウェーブ", directional: true, level: (phase, k, m) => (Math.cos(2 * Math.PI * (phase - k / m)) + 1) / 2, shortestStep: () => 0.5 },
};

export const DIRECTION_LABELS: Record<Direction, string> = {
  right: "右へ",
  left: "左へ",
  outward: "中央から両側へ",
  inward: "両側から中央へ",
};

export const PALETTE_LABELS: Record<Palette, string> = {
  single: "単色",
  rainbow: "カラフル",
};

/** 向きに沿った器具 i の順番 k と、順番の数 m */
export function slotOf(direction: Direction, i: number, n: number): { k: number; m: number } {
  const half = Math.ceil(n / 2);
  // 中央からの距離。8 台なら d・e が 0、a・h が 3
  const fromCenter = Math.floor(Math.abs(2 * i - (n - 1)) / 2);
  switch (direction) {
    case "right":
      return { k: i, m: n };
    case "left":
      return { k: n - 1 - i, m: n };
    case "outward":
      return { k: fromCenter, m: half };
    case "inward":
      return { k: half - 1 - fromCenter, m: half };
  }
}

// h は 0〜1
function hsvToRgb(h: number): Rgb {
  const k = (n: number) => (n + h * 6) % 6;
  const f = (n: number) => 1 - Math.max(0, Math.min(k(n), 4 - k(n), 1));
  return [f(5) * 255, f(3) * 255, f(1) * 255];
}

// カラフルの色相が 1 回りする周期の数。光り方の周期ごとに色が飛ばないよう、ゆっくり回す
const HUE_TURN_CYCLES = 8;

export function renderEffect(effect: Effect, t: number, i: number, n: number): Rgb {
  const phase = t * effect.speed;
  const { k, m } = slotOf(effect.direction, i, n);
  const base = effect.palette === "rainbow" ? hsvToRgb(frac(k / m + phase / HUE_TURN_CYCLES)) : effect.color;
  const v = PATTERN_DEFS[effect.pattern].level(phase, k, m, i) * effect.brightness;
  return base.map((c) => Math.round(Math.max(0, Math.min(255, c * v)))) as Rgb;
}

/** 明るさが切り替わる最短の間隔（t の単位）。切り替わりのない光り方と、速さ 0 は null */
export function shortestStep(effect: Effect, n: number): number | null {
  const ratio = PATTERN_DEFS[effect.pattern].shortestStep(slotOf(effect.direction, 0, n).m);
  return ratio === null || effect.speed <= 0 ? null : ratio / effect.speed;
}

/** 向きが見た目に効くか。動く光り方か、カラフルのとき */
export const usesDirection = (effect: Pick<Effect, "pattern" | "palette">) => PATTERN_DEFS[effect.pattern].directional || effect.palette === "rainbow";

export function effectLabel(effect: Effect): string {
  const parts = [PATTERN_DEFS[effect.pattern].label];
  if (usesDirection(effect)) parts.push(DIRECTION_LABELS[effect.direction]);
  if (effect.palette !== "single") parts.push(PALETTE_LABELS[effect.palette]);
  return parts.join("・");
}

// よく使う組み合わせ。押すと、光り方・向き・色の付け方・速さをまとめて変える。色を持つものは色も変える
export type Preset = { label: string; effect: Omit<Effect, "color" | "brightness"> & { color?: Rgb } };

const WHITE: Rgb = [255, 255, 255];

export const PRESETS: Preset[] = [
  { label: "サビ前フラッシュ", effect: { pattern: "pulse", direction: "right", palette: "single", speed: 1, color: WHITE } },
  { label: "拍ごとに光る", effect: { pattern: "pulse", direction: "right", palette: "single", speed: 4 } },
  { label: "1 拍おきに点滅", effect: { pattern: "flash", direction: "right", palette: "single", speed: 2 } },
  { label: "拍ごとに交互", effect: { pattern: "alternate", direction: "right", palette: "single", speed: 2 } },
  { label: "拍ごとにランダム", effect: { pattern: "sparkle", direction: "right", palette: "rainbow", speed: 4 } },
  { label: "右へ流れる", effect: { pattern: "chase", direction: "right", palette: "single", speed: 0.5 } },
  { label: "左右へ広がる", effect: { pattern: "chase", direction: "outward", palette: "single", speed: 1 } },
  { label: "中央へ集まる", effect: { pattern: "fill", direction: "inward", palette: "single", speed: 1 } },
  { label: "ゆっくりウェーブ", effect: { pattern: "wave", direction: "right", palette: "single", speed: 0.5 } },
  { label: "虹", effect: { pattern: "solid", direction: "right", palette: "rainbow", speed: 1 } },
];

export const applyPreset = (effect: Effect, preset: Preset): Effect => ({ ...effect, ...preset.effect, color: preset.effect.color ?? effect.color });
