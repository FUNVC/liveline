// 器具 1 台ぶんの色を、時刻 t と器具の位置 i から返す純関数。
// CH1〜4（明るさ・R・G・B）だけで表せるので、CH5 以降の挙動が違う器具でも共通で動く。
// 演出は「明るさの変わり方 × ライトの選ばれ方 × 向き × 色の付け方」の組み合わせで作る。
// ライトの選ばれ方が、周期を何ステップに分けて、各ステップでどの器具を選ぶかを決める。
// 選ばれた器具は、そのステップの間、明るさの変わり方にしたがって明るさを変える。
// speed は「渡す時刻 t の単位あたりの周期の数」。

import type { Direction, Effect, Envelope, Palette, Rgb, Select } from "@liveline/shared";

const frac = (x: number) => x - Math.floor(x);

// 周期ごとに変わる 0〜1 の疑似乱数。同じ時刻なら同じ値になり、シークしても同じ光り方に戻る
const random = (step: number, i: number) => frac(Math.sin(step * 12.9898 + i * 78.233) * 43758.5453);

// ランダムで選ばれる器具の割合
const RANDOM_RATE = 0.4;

type EnvelopeDef = {
  label: string;
  // 明るさ（0〜1）。u は、ステップの始まりからの進み（0〜1）
  level(u: number): number;
  // 明るさが急に切り替わる最短の間隔を、ステップの長さに対する割合で返す。切り替わりがなければ null
  shortestStep: number | null;
};

export const ENVELOPE_DEFS: Record<Envelope, EnvelopeDef> = {
  hold: { label: "点灯のまま", level: () => 1, shortestStep: null },
  flash: { label: "ついたり消えたり", level: (u) => (u < 0.5 ? 1 : 0), shortestStep: 0.5 },
  // 暗いところから明るくなり、また暗くなる
  smooth: { label: "ゆっくりついて消える", level: (u) => (1 - Math.cos(2 * Math.PI * u)) / 2, shortestStep: 0.5 },
  // ステップの頭でパッと点き、終わりに向けて暗くなる。速さ 1 を 1 小節に置くと、サビ前の 1 発になる
  pulse: { label: "パルス", level: (u) => (1 - u) ** 2, shortestStep: 1 },
};

type SelectDef = {
  label: string;
  // 器具の並びに沿って動くか。動かない選ばれ方では、向きは色の並び（カラフルのとき）にだけ効く
  directional: boolean;
  /**
   * 周期の中のステップの数。m は向きに沿った器具の順番の数
   */
  steps(m: number): number;
  /**
   * 器具が選ばれているか。s は始まりから数えたステップ番号（周期をまたいで増える）、
   * k は向きに沿った器具の順番（0 から）、i は器具の位置。外向き・内向きは左右の 2 台が同じ順番になる
   */
  picked(s: number, k: number, m: number, i: number): boolean;
};

export const SELECT_DEFS: Record<Select, SelectDef> = {
  all: { label: "全部同じ", directional: false, steps: () => 1, picked: () => true },
  alternate: { label: "交互", directional: false, steps: () => 2, picked: (s, _k, _m, i) => (i + s) % 2 === 0 },
  random: { label: "ランダム", directional: false, steps: () => 1, picked: (s, _k, _m, i) => random(s, i) < RANDOM_RATE },
  // 1 台ずつ選んで移る
  chase: { label: "順番に 1 つずつ", directional: true, steps: (m) => m, picked: (s, k, m) => k === s % m },
  // 1 台ずつ増やしていき、全部選ばれたら最初から
  fill: { label: "順に増えて全部", directional: true, steps: (m) => m, picked: (s, k, m) => k <= s % m },
  // 選ばずに、全部の器具が向きに沿って 1 台ぶんずつずれて動く。ステップの代わりに、器具ごとにずらした周期で動かす
  flow: { label: "ずらして流れる", directional: true, steps: () => 1, picked: () => true },
};

export const DIRECTION_LABELS: Record<Direction, string> = {
  right: "右へ",
  left: "左へ",
  outward: "中央から両側へ",
  inward: "両側から中央へ",
};

export const PALETTE_LABELS: Record<Palette, string> = {
  single: "単色",
  alternate: "交互に 2 色",
  split: "左右に 2 色",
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

// カラフルの色相が 1 回りする時間（t の単位）。光り方の速さとは関係なく、ゆっくり回す
const HUE_TURN_T = 8;

function baseColor(effect: Effect, t: number, i: number, n: number, k: number, m: number): Rgb {
  // 色切り替えリズムの周期ごとに、2 色の割り当てが入れ替わる。0 のときは入れ替えない
  const swap = Math.floor(t * effect.colorRhythm) % 2;
  switch (effect.palette) {
    case "single":
      return effect.color;
    case "alternate":
      return (i + swap) % 2 === 0 ? effect.color : effect.color2;
    case "split":
      return (i < n / 2) === (swap === 0) ? effect.color : effect.color2;
    case "rainbow":
      return hsvToRgb(frac(k / m + t / HUE_TURN_T));
  }
}

export function renderEffect(effect: Effect, t: number, i: number, n: number): Rgb {
  const phase = t * effect.speed;
  const { k, m } = slotOf(effect.direction, i, n);
  const select = SELECT_DEFS[effect.select];
  let level = 0;
  if (effect.select === "flow") {
    level = ENVELOPE_DEFS[effect.envelope].level(frac(phase - k / m));
  } else {
    const steps = select.steps(m);
    const position = phase * steps;
    if (select.picked(Math.floor(position), k, m, i)) level = ENVELOPE_DEFS[effect.envelope].level(frac(position));
  }
  // 追加パルスは、ここまでで決まった明るさに掛ける。時刻は、演出の頭から数える
  if (effect.pulseOn) level *= ENVELOPE_DEFS.pulse.level(frac(t * effect.pulseSpeed));
  const v = level * effect.brightness;
  return baseColor(effect, t, i, n, k, m).map((c) => Math.round(Math.max(0, Math.min(255, c * v)))) as Rgb;
}

/** 明るさが切り替わる最短の間隔（t の単位）。切り替わりのない光り方と、速さ 0 は null */
export function shortestStep(effect: Effect, n: number): number | null {
  const { m } = slotOf(effect.direction, 0, n);
  const stepLength = 1 / SELECT_DEFS[effect.select].steps(m);
  const envelopeStep = ENVELOPE_DEFS[effect.envelope].shortestStep;
  // 点灯のままでも、選ばれる器具が入れ替わるときは切り替わる
  const edge = envelopeStep === null ? (effect.select === "all" || effect.select === "flow" ? null : 1) : envelopeStep;
  const steps = [edge === null || effect.speed <= 0 ? null : (edge * stepLength) / effect.speed, effect.pulseOn && effect.pulseSpeed > 0 ? 1 / effect.pulseSpeed : null];
  const found = steps.filter((v): v is number => v !== null);
  return found.length > 0 ? Math.min(...found) : null;
}

/** 向きが見た目に効くか。動く選ばれ方か、カラフルのとき */
export const usesDirection = (effect: Pick<Effect, "select" | "palette">) => SELECT_DEFS[effect.select].directional || effect.palette === "rainbow";

/** 2 色目を使う色の付け方か */
export const usesSecondColor = (palette: Palette) => palette === "alternate" || palette === "split";

export function effectLabel(effect: Effect): string {
  const parts = [SELECT_DEFS[effect.select].label, ENVELOPE_DEFS[effect.envelope].label];
  if (usesDirection(effect)) parts.push(DIRECTION_LABELS[effect.direction]);
  if (effect.palette !== "single") parts.push(PALETTE_LABELS[effect.palette]);
  if (effect.pulseOn) parts.push("＋パルス");
  return parts.join("・");
}
