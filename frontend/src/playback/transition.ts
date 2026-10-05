// ライブの位置から、映像出力が見せる状態を決める純粋関数。
// 位置だけで決まるので、開始・シーク・復帰のどこからでも同じ状態になる。

import type { LiveSettings } from "@textalive/shared";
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
