// 器具の設定と「今の場面」から、DMX の全チャンネルの値を作る。
// CH1（明るさ）は 255 に固定し、CH2〜4 に色を入れる。CH5 以降は 0 のまま（器具固有の機能は使わない）。

import { isFlashing } from "../playback/syncTest";
import type { Effect, Rgb } from "@textalive/shared";
import { renderEffect } from "./effects";
import { FIXTURE_IDS, type FixtureId, type FixtureSettings } from "@textalive/shared";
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
      return hit ? renderEffect(hit.effect, hit.beats, i, n) : BLACK;
    }
  }
}

/**
 * t は場面の時刻（秒）。演出では場面の開始からの経過、同期確認ではテスト開始からの位置、曲の演出データでは曲の先頭からの位置。
 * 器具ごとの遅延の分だけ先の時刻の値を使い、遅れて光る器具を補う
 */
export function composeFrame(fixtures: Record<FixtureId, FixtureSettings>, scene: Scene, t: number): Uint8Array {
  const frame = new Uint8Array(DMX_SLOTS);
  const active = FIXTURE_IDS.filter((id) => fixtures[id].address !== null);
  active.forEach((id, i) => {
    const { address, delayMs } = fixtures[id];
    frame[address! - 1] = 255;
    frame.set(colorOf(scene, id, t + delayMs / 1000, i, active.length), address!);
  });
  return frame;
}
