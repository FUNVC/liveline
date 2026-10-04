// タイミング編集の計算。タイミングは文字にだけ持たせるので、単語・フレーズの操作は
// 「文字番号の範囲 [from, to) に対する操作」として扱う。
import type { Lyrics, Timing } from "../shared/model";

export type CharRange = { from: number; to: number };

export type PhraseUnit = { range: CharRange; words: CharRange[] };

export function units(lyrics: Lyrics): PhraseUnit[] {
  let index = 0;
  return lyrics.phrases.map((p) => {
    const start = index;
    const words = p.words.map((w) => {
      const range = { from: index, to: index + w.chars.length };
      index = range.to;
      return range;
    });
    return { range: { from: start, to: index }, words };
  });
}

export function rangeSpan(timings: Timing[], r: CharRange): Timing {
  return [timings[r.from][0], timings[r.to - 1][1]];
}

// 隣の文字の終了と開始。この間からはみ出す操作は、操作時に止める
function limits(timings: Timing[], r: CharRange): { lo: number; hi: number } {
  return {
    lo: r.from > 0 ? timings[r.from - 1][1] : 0,
    hi: r.to < timings.length ? timings[r.to][0] : Infinity,
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

// 範囲全体を delta だけ動かす。長さは変えない。動かせる幅がなければ何もしない
export function moveRange(timings: Timing[], r: CharRange, delta: number): Timing[] {
  const [start, end] = rangeSpan(timings, r);
  const { lo, hi } = limits(timings, r);
  const min = lo - start;
  const max = hi - end;
  const d = min <= max ? clamp(Math.round(delta), min, max) : 0;
  return timings.map((t, i) => (i >= r.from && i < r.to ? [t[0] + d, t[1] + d] : t));
}

// 範囲の開始または終了を ms に動かし、中の文字を比率を保って伸縮する。
// 反対側の端は越えられない。元の長さが 0 のときは全文字を新しい開始に置く
export function resizeRange(
  timings: Timing[],
  r: CharRange,
  edge: "start" | "end",
  ms: number,
): Timing[] {
  const [oldStart, oldEnd] = rangeSpan(timings, r);
  const { lo, hi } = limits(timings, r);
  const start = edge === "start" ? clamp(Math.round(ms), lo, oldEnd) : oldStart;
  const end = edge === "end" ? clamp(Math.round(ms), oldStart, hi) : oldEnd;
  const length = oldEnd - oldStart;
  const map = (t: number) =>
    length === 0 ? start : Math.round(start + ((t - oldStart) * (end - start)) / length);
  return timings.map((t, i) => (i >= r.from && i < r.to ? [map(t[0]), map(t[1])] : t));
}

// 候補点のうち value に近いもの（thresholdMs 以内）を返す。なければ value のまま
export function snap(value: number, points: number[], thresholdMs: number): number {
  let best = value;
  let bestDistance = thresholdMs;
  for (const p of points) {
    const d = Math.abs(p - value);
    if (d <= bestDistance) {
      best = p;
      bestDistance = d;
    }
  }
  return best;
}

// 範囲の外側の隣接境界（スナップ候補）
export function neighborBounds(timings: Timing[], r: CharRange): number[] {
  const { lo, hi } = limits(timings, r);
  return Number.isFinite(hi) ? [lo, hi] : [lo];
}

// 範囲 r の文字の時刻が、a と b で同じか
export const sameRange = (a: Timing[], b: Timing[], r: CharRange): boolean =>
  a.slice(r.from, r.to).every((t, i) => t[0] === b[r.from + i][0] && t[1] === b[r.from + i][1]);

// base のうち範囲 r の外は変えず、中だけ from の値にする
export const replaceRange = (base: Timing[], from: Timing[], r: CharRange): Timing[] =>
  base.map((t, i) => (i >= r.from && i < r.to ? from[i] : t));
