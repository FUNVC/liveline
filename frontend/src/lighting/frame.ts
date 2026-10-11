// 器具の設定と「今の場面」から、DMX の全チャンネルの値を作る。
// CH1（明るさ）は 255 に固定し、CH2〜4 に色を入れる。CH5 以降は 0 のまま（器具固有の機能は使わない）。

import { isFlashing } from "../playback/syncTest";
import type { Effect, Rgb } from "@liveline/shared";
import { renderEffect } from "./effects";
import type { FixtureId, FixtureSettings } from "@liveline/shared";
import { parOrder } from "./fixtures";
import type { Track } from "./track";

export const DMX_SLOTS = 512;

export type Scene =
  | { kind: "off" }
  // 配線とアドレスの確認用に、1 台だけを白く点ける
  | { kind: "single"; id: FixtureId }
  | { kind: "effect"; effect: Effect }
  // 同期確認のテスト再生。映像の点滅と同じ瞬間に、全器具を白く点滅する
  | { kind: "sync" }
  // 曲の演出データ。t は曲の先頭からの位置
  | { kind: "track"; track: Track };

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];

function colorOf(scene: Scene, id: FixtureId, t: number, i: number, n: number): Rgb {
  switch (scene.kind) {
    case "off":
      return BLACK;
    case "single":
      return scene.id === id ? WHITE : BLACK;
    case "effect":
      return renderEffect(scene.effect, t, i, n);
    case "sync":
      return isFlashing(t) ? WHITE : BLACK;
    case "track": {
      const hit = scene.track.at(t);
      return hit ? renderEffect(hit.effect, hit.bars, i, n) : BLACK;
    }
  }
}

// 仮想フェードで平均を取るときの、サンプルの間隔（秒）。送信の間隔（25ms）に合わせる
const FADE_SAMPLE_STEP = 0.025;

// 配線確認と同期確認は、点灯の瞬間をそのまま見たいのでフェードをかけない
const FADEABLE: ReadonlySet<Scene["kind"]> = new Set(["effect", "track"]);

/**
 * 区間 [t - fadeMs, t] の色の平均を返す。切り替わりが fadeMs かけて直線的に変わる。
 * 前のフレームを引き継がず時刻だけから決めるので、再生位置を飛ばしても前の色から滑らない
 */
function fadedColor(scene: Scene, id: FixtureId, t: number, i: number, n: number, fadeMs: number): Rgb {
  if (!(fadeMs > 0) || !FADEABLE.has(scene.kind)) return colorOf(scene, id, t, i, n);
  const samples = Math.ceil(fadeMs / 1000 / FADE_SAMPLE_STEP) + 1;
  const sum: Rgb = [0, 0, 0];
  for (let k = 0; k < samples; k++) {
    const rgb = colorOf(scene, id, t - (fadeMs / 1000) * (k / (samples - 1)), i, n);
    for (let c = 0; c < 3; c++) sum[c] += rgb[c];
  }
  return sum.map((v) => Math.round(v / samples)) as Rgb;
}

/**
 * t は場面の時刻（秒）。演出では場面の開始からの経過、同期確認ではテスト開始からの位置、曲の演出データでは曲の先頭からの位置。
 * 器具ごとの遅延の分だけ先の時刻の値を使い、遅れて光る器具を補う。
 * 器具ごとのフェードは、変化をなだらかにして、内蔵のフェードがかかる器具と見た目を揃える
 */
export function composeFrame(fixtures: Record<FixtureId, FixtureSettings>, scene: Scene, t: number, enabled = true): Uint8Array {
  const frame = new Uint8Array(DMX_SLOTS);
  if (!enabled) return frame;
  const order = parOrder(fixtures);
  order.forEach((id, i) => {
    const { address, delayMs, fadeMs } = fixtures[id];
    if (address === null) return;
    frame[address - 1] = 255;
    frame.set(fadedColor(scene, id, t + delayMs / 1000, i, order.length, fadeMs), address);
  });
  return frame;
}
