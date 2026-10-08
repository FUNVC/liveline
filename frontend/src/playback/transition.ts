// ライブの位置から、映像出力が見せる状態を決める純粋関数。
// 位置だけで決まるので、開始・シーク・復帰のどこからでも同じ状態になる。

import type { LiveSettings } from "@liveline/shared";
import { expectedPos } from "./clock";
import type { OutputState } from "./protocol";
import { isFlashing } from "./syncTest";
import { songIndexAt, type Range, type Span } from "./timeline";

export type Visual =
  | { kind: "ended" }
  | {
      kind: "song";
      index: number;
      // 曲の先頭からの位置
      localSec: number;
      // 映像の明るさ。フェードアウト／フェードインで 1 から下がる
      opacity: number;
      // 前曲の最終フレームを重ねる濃さ。クロスフェードで 1 から 0 へ下がる
      crossfade: number;
    };

export function visualAt(spans: readonly Span[], range: Range, transition: LiveSettings["transition"], posSec: number): Visual {
  if (posSec >= range.endSec) return { kind: "ended" };
  const pos = Math.max(posSec, range.startSec);
  const index = songIndexAt(spans, pos);
  const song = spans[index];
  const localSec = pos - song.startSec;
  const visual: Visual = { kind: "song", index, localSec, opacity: 1, crossfade: 0 };

  const hasPrev = index > range.firstIndex;
  const hasNext = song.startSec + song.durationSec < range.endSec;
  const { mode, fadeOutSec, fadeInSec } = transition;
  const fadingIn = hasPrev && fadeInSec > 0 && localSec < fadeInSec;

  if (mode === "fadeOutIn") {
    const fadingOut = hasNext && fadeOutSec > 0 && localSec > song.durationSec - fadeOutSec;
    if (fadingIn) visual.opacity = localSec / fadeInSec;
    if (fadingOut) visual.opacity = Math.min(visual.opacity, (song.durationSec - localSec) / fadeOutSec);
  } else if (mode === "crossfade" && fadingIn) {
    visual.crossfade = 1 - localSec / fadeInSec;
  }
  return visual;
}

/** 出力が見せるライブの位置。offsetSec はその出力の補正。再生中は、音声が鳴り出す前（開始の余裕の間）なら開始位置より手前になる */
export function outputPos(s: OutputState, offsetSec: number, epochMs: number): number {
  const base = s.phase === "playing" && s.anchor ? expectedPos(s.anchor, epochMs) : s.posSec;
  return base + offsetSec;
}

export type Look =
  // 同期確認のテスト再生。on のとき白く光らせる
  | { kind: "flash"; on: boolean }
  // 黒の上に、開始前・終了後の画像を opacity の濃さで出す。url がなければ黒だけ
  | { kind: "image"; url: string | null; opacity: number }
  | Extract<Visual, { kind: "song" }>;

/**
 * 出力の状態と時刻から、その出力が見せるもの。kind は映像の種類（画像の選び分けに使う）、offsetSec はその出力の補正。
 * 出力ウィンドウと操作画面のプレビューが、同じ規則で表示を決めるために共用する。動画の動かし方（シーク・速度）は、それぞれの側で決める
 */
export function lookAt(s: OutputState, kind: "lyric" | "motion", offsetSec: number, epochMs: number): Look {
  if (s.syncTest) return { kind: "flash", on: isFlashing(expectedPos(s.syncTest, epochMs) + offsetSec) };
  if (s.phase === "standby") return { kind: "image", url: s.images[kind === "lyric" ? "standbyLyric" : "standbyMotion"], opacity: 1 };
  if (s.phase === "ended" && s.endedAtEpochMs !== null) return endedLook(s, kind, s.endedAtEpochMs - offsetSec * 1000, epochMs);
  if (!s.range) return { kind: "image", url: null, opacity: 0 };
  const v = visualAt(s.songs, s.range, s.transition, outputPos(s, offsetSec, epochMs));
  if (v.kind === "song") return v;
  const endAt = s.anchor ? s.anchor.atEpochMs + (s.range.endSec - s.anchor.posSec) * 1000 - offsetSec * 1000 : epochMs;
  return endedLook(s, kind, endAt, epochMs);
}

// 通しの終了後は、映像を黒にして終了画像を黒からフェードインする。リハーサルは黒のまま待機に戻る
function endedLook(s: OutputState, kind: "lyric" | "motion", endAt: number, epochMs: number): Look {
  const url = s.mode === "live" ? s.images[kind === "lyric" ? "endLyric" : "endMotion"] : null;
  const t = (epochMs - endAt) / 1000;
  const fade = s.endFadeSec > 0 ? Math.max(0, Math.min(1, t / s.endFadeSec)) : t >= 0 ? 1 : 0;
  return { kind: "image", url, opacity: url ? fade : 0 };
}
