// 器具の設定と「今の場面」から、DMX の全チャンネルの値を作る。
// CH1（明るさ）は 255 に固定し、CH2〜4 に色を入れる。CH5 以降は 0 のまま（器具固有の機能は使わない）。

import { isFlashing } from "../playback/syncTest";
import type { Effect, Rgb } from "@textalive/shared";
import { renderEffect } from "./effects";
import { FIXTURE_IDS, type FixtureId, type FixtureSettings } from "./fixtures";

export const DMX_SLOTS = 512;

export type Scene =
  | { kind: "off" }
  // 配線とアドレスの確認用に、1 台だけを白く点ける
  | { kind: "single"; id: FixtureId }
  | { kind: "effect"; effect: Effect }
  // 同期確認のテスト再生。映像の点滅と同じ瞬間に、全器具を白く点滅する
  | { kind: "sync" };

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];

/**
 * t は場面の時刻（秒）。演出では場面の開始からの経過、同期確認ではテスト開始からの位置。
 * 器具ごとの遅延の分だけ先の時刻の値を使い、遅れて光る器具を補う
 */
export function composeFrame(fixtures: Record<FixtureId, FixtureSettings>, scene: Scene, t: number): Uint8Array {
  const frame = new Uint8Array(DMX_SLOTS);
  const active = FIXTURE_IDS.filter((id) => fixtures[id].address !== null);
  active.forEach((id, i) => {
    const { address, delayMs } = fixtures[id];
    const ahead = t + delayMs / 1000;
    const rgb =
      scene.kind === "effect"
        ? renderEffect(scene.effect, ahead, i, active.length)
        : scene.kind === "sync"
          ? isFlashing(ahead)
            ? WHITE
            : BLACK
          : scene.kind === "single" && scene.id === id
            ? WHITE
            : BLACK;
    frame[address! - 1] = 255;
    frame.set(rgb, address!);
  });
  return frame;
}
