// 文字ごとの動きの計算。Math.random は使わず、番号から決まる値（hash01）でばらつかせる。
// 書き出しは区間ごとに描き直して再開することがあるので、同じ時刻なら必ず同じ絵になる必要がある
import type { Preset } from "../shared/presets";

// pop で文字が現れるときの拡大が収まるまでの時間
export const POP_MS = 220;
// fly・slam で、歌い始めの何ミリ秒前から動き始めるか
export const FLY_MS = 380;
export const SLAM_MS = 160;
// flicker で点滅が続く時間と、点滅 1 回の長さ
export const FLICKER_MS = 240;
const FLICKER_STEP_MS = 40;
// 消えているネオン管の薄さ
const UNLIT_ALPHA = 0.12;
export const SPARK_MS = 700;
// drop で、歌い始めの何ミリ秒前から落ち始めるかと、着地してから弾みが収まるまでの時間
export const DROP_MS = 350;
export const BOUNCE_MS = 450;
// write で、ペン先が歌より何ミリ秒先を進むかと、歌ってからインクが塗り終わるまでの時間
export const WRITE_LEAD_MS = 300;
const INK_MS = 250;

// a と b から決まる 0 以上 1 未満の値
export function hash01(a: number, b = 0): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const clamp01 = (p: number) => Math.min(Math.max(p, 0), 1);
export const easeOut = (p: number) => 1 - (1 - p) ** 3;
// 少し行き過ぎてから戻る
const easeOutBack = (p: number) => 1 + 2.7 * (p - 1) ** 3 + 1.7 * (p - 1) ** 2;

// 文字の本来の位置からのずれ。x・y は unit（文字の大きさ）と同じ単位
export type Pose = { alpha: number; x: number; y: number; scale: number; rotation: number };
const REST: Pose = { alpha: 1, x: 0, y: 0, scale: 1, rotation: 0 };

// 歌い始め（startMs）に合わせた文字の登場。fly と slam は歌い始めに着地するよう、その前から動き始める
export function enterPose(mode: Preset["mode"], tMs: number, startMs: number, seed: number, unit: number): Pose {
  switch (mode) {
    case "pop": {
      const p = clamp01((tMs - startMs) / POP_MS);
      return { ...REST, alpha: tMs >= startMs ? 1 : 0, scale: 1 + 0.45 * (1 - easeOut(p)) };
    }
    case "fly": {
      const p = clamp01((tMs - (startMs - FLY_MS)) / FLY_MS);
      if (p === 0) return { ...REST, alpha: 0 };
      const angle = hash01(seed, 1) * Math.PI * 2;
      const d = (1 - easeOutBack(p)) * unit * 3;
      const rest = 1 - easeOut(p);
      return {
        alpha: Math.min(p * 2, 1),
        x: Math.cos(angle) * d,
        y: Math.sin(angle) * d,
        scale: 1 + 1.5 * rest,
        rotation: (hash01(seed, 2) - 0.5) * 2.4 * rest,
      };
    }
    case "slam": {
      const p = clamp01((tMs - (startMs - SLAM_MS)) / SLAM_MS);
      if (p === 0) return { ...REST, alpha: 0 };
      return { ...REST, alpha: p, scale: 1 + 3 * (1 - p) ** 2 };
    }
    case "flicker": {
      if (tMs < startMs) return { ...REST, alpha: UNLIT_ALPHA };
      if (tMs - startMs >= FLICKER_MS) return REST;
      const step = Math.floor((tMs - startMs) / FLICKER_STEP_MS);
      return { ...REST, alpha: hash01(seed, step) < 0.55 ? 1 : 0.25 };
    }
    case "drop": {
      if (tMs < startMs - DROP_MS) return { ...REST, alpha: 0 };
      if (tMs < startMs) {
        // 重力で加速しながら落ちる
        const p = (tMs - (startMs - DROP_MS)) / DROP_MS;
        return { ...REST, alpha: Math.min(p * 3, 1), y: -unit * 3 * (1 - p * p) };
      }
      const q = (tMs - startMs) / BOUNCE_MS;
      if (q >= 1) return REST;
      // 2 回弾んで、だんだん低くなる
      return {
        ...REST,
        y: -unit * 0.4 * Math.abs(Math.sin(q * Math.PI * 2)) * (1 - q) ** 2,
        rotation: (hash01(seed, 5) - 0.5) * 0.3 * (1 - q),
      };
    }
    case "write":
      // 手で書いたように、文字ごとに少し傾けて上下をずらす。インクの濃さは inkAlpha で別に付ける
      return { ...REST, y: (hash01(seed, 7) - 0.5) * unit * 0.08, rotation: (hash01(seed, 6) - 0.5) * 0.12 };
    case "wipe":
    case "static":
      return REST;
  }
}

// write で、歌った文字にインクが染みていく濃さ（0〜1）
export const inkAlpha = (tMs: number, startMs: number) => clamp01((tMs - startMs) / INK_MS);

// 退場のずれ。p は退場の進み具合（0〜1）。scatter は飛び散り、fall は文字ごとに少しずつ遅れて下へ落ちる
export function exitPose(
  motion: Preset["motion"],
  p: number,
  seed: number,
  unit: number,
): { x: number; y: number; rotation: number } {
  if (motion === "scatter") {
    const angle = hash01(seed, 3) * Math.PI * 2;
    const d = p * p * unit * 4;
    return { x: Math.cos(angle) * d, y: Math.sin(angle) * d, rotation: (hash01(seed, 4) - 0.5) * 4 * p };
  }
  if (motion === "fall") {
    const q = clamp01((p - 0.4 * hash01(seed, 8)) / 0.6);
    return { x: 0, y: q * q * unit * 8, rotation: (hash01(seed, 9) - 0.5) * 1.5 * q };
  }
  return { x: 0, y: 0, rotation: 0 };
}

// 歌い始めに文字から飛び散る粒。文字の中心からの位置で返す
export function sparks(
  tMs: number,
  startMs: number,
  seed: number,
  count: number,
  unit: number,
): { x: number; y: number; r: number; alpha: number }[] {
  const p = (tMs - startMs) / SPARK_MS;
  if (p < 0 || p >= 1) return [];
  return Array.from({ length: count }, (_, k) => {
    const angle = hash01(seed, 10 + k) * Math.PI * 2;
    const d = unit * (0.5 + 1.2 * hash01(seed, 40 + k)) * easeOut(p);
    return {
      x: Math.cos(angle) * d,
      // 少し落ちていく
      y: Math.sin(angle) * d + unit * 0.6 * p * p,
      r: unit * 0.06 * (1 - p) * (0.5 + hash01(seed, 70 + k)),
      alpha: 1 - p,
    };
  });
}

// 昇順の times のうち、tMs 以下で一番遅い時刻。なければ null
export function latest(times: number[], tMs: number): number | null {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= tMs) lo = mid + 1;
    else hi = mid;
  }
  return lo === 0 ? null : times[lo - 1];
}

// 直近の時刻からの経過で、1 から 0 へ減っていく強さ。まだ一度も来ていなければ 0
export function hitStrength(times: number[], tMs: number, decayMs: number): number {
  const last = latest(times, tMs);
  return last === null ? 0 : Math.exp(-(tMs - last) / decayMs);
}
