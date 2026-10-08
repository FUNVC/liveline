import type { CheckResult } from "@liveline/shared";
import { tapTargets, type Lyrics } from "../shared/model";

// 打った時刻の近くの立ち上がりとの差を測る窓（打った時刻の前・後 ms）。遅れる側に広くとる
const LATENCY_WINDOW = { before: 500, after: 150 };
// 立ち上がりに合わせる窓。打った時刻（遅れを引いたあと）の前・後 ms
const SNAP_WINDOW = { before: 150, after: 60 };
// フレーズの終わりを、発声区間の終わりに合わせる窓（前後 ms）
const END_WINDOW_MS = 300;
// 要確認の目安: 強制アラインメントの位置とのずれ、補正で動いた量（ms）
export const FORCED_DIFF_MS = 200;
export const MOVED_MS = 100;

export type ReviewReason = "forced" | "moved" | "noOnset";

export type ReviewItem = {
  key: string;
  phrase: number;
  wordIndex: number;
  text: string;
  // 補正後の時刻
  ms: number;
  reasons: ReviewReason[];
};

export type Correction = {
  // 補正後のタップ。キーは打った値と同じ
  taps: Record<string, number>;
  latencyMs: number;
  review: ReviewItem[];
};

// 歌声で確認したときの結果と、そのときのタップ
export type Check = { vocal: CheckResult; taps: Record<string, number> };

export const tapsChanged = (a: Record<string, number>, b: Record<string, number>) => {
  const keys = Object.keys(a);
  return keys.length !== Object.keys(b).length || keys.some((k) => a[k] !== b[k]);
};

const median = (values: number[]) => {
  const sorted = [...values].sort((x, y) => x - y);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

// points のうち、[ref - before, ref + after] にあって ref に一番近いもの
function nearest(points: number[], ref: number, window: { before: number; after: number }): number | undefined {
  let best: number | undefined;
  for (const p of points) {
    if (p < ref - window.before || p > ref + window.after) continue;
    if (best === undefined || Math.abs(p - ref) < Math.abs(best - ref)) best = p;
  }
  return best;
}

// 打った時刻を歌声に合わせて補正する。保存せず、打った時刻と検出結果から毎回計算する。
// 1. 立ち上がりとの差の中央値を、そのユーザーの遅れとみなして全部から引く
// 2. 音節の頭は近くの立ち上がりに、フレーズの終わりは発声区間の終わりに合わせる
// 3. 同じフレーズの中で順番が入れ替わる、隣と重なる補正はしない
export function correctTaps(lyrics: Lyrics, taps: Record<string, number>, vocal: CheckResult): Correction {
  const targets = tapTargets(lyrics, { chars: true, ends: true });
  const onsets = vocal.onsets.map(([ms]) => ms);
  const segmentEnds = vocal.segments.map(([, end]) => end);

  const gaps: number[] = [];
  for (const t of targets) {
    if (t.kind === "end" || taps[t.key] === undefined) continue;
    const onset = nearest(onsets, taps[t.key], LATENCY_WINDOW);
    if (onset !== undefined) gaps.push(taps[t.key] - onset);
  }
  const latencyMs = gaps.length ? Math.round(median(gaps)) : 0;

  const corrected: Record<string, number> = {};
  const review: ReviewItem[] = [];
  const phrases = [...new Set(targets.map((t) => t.phrase))];
  for (const phrase of phrases) {
    const tapped = targets
      .filter((t) => t.phrase === phrase && taps[t.key] !== undefined)
      .map((t) => ({ t, base: Math.max(taps[t.key] - latencyMs, 0) }));
    let previous = -Infinity;
    tapped.forEach(({ t, base }, i) => {
      const snapped = t.kind === "end"
        ? nearest(segmentEnds, base, { before: END_WINDOW_MS, after: END_WINDOW_MS })
        : nearest(onsets, base, SNAP_WINDOW);
      const following = tapped[i + 1]?.base ?? Infinity;
      const ms = snapped !== undefined && snapped > previous && snapped < following ? snapped : base;
      previous = ms;
      corrected[t.key] = ms;
      if (t.kind === "end") return;

      const reasons: ReviewReason[] = [];
      // 強制アラインメントは単語の開始だけを求める
      const forced = t.kind === "word" ? vocal.forced[t.key] : undefined;
      if (forced !== undefined && Math.abs(ms - forced) >= FORCED_DIFF_MS) reasons.push("forced");
      if (Math.abs(ms - base) >= MOVED_MS) reasons.push("moved");
      if (snapped === undefined) reasons.push("noOnset");
      if (reasons.length) {
        review.push({ key: t.key, phrase, wordIndex: t.wordIndex, text: t.kind === "word" ? t.word : t.text, ms, reasons });
      }
    });
  }
  return { taps: corrected, latencyMs, review };
}
