// ムービングLED 1 台の向きと色を、演出と時刻から決める純関数。

import { type MovingEffect, type Rgb } from "@liveline/shared";
import { renderEffect, slotOf } from "./effects";

export type MovingState = {
  pan: number;
  tilt: number;
  // 色だけ（いちばん強い成分が 255。消灯は 0,0,0）
  color: Rgb;
  // 明るさだけ（0〜1）。color には明るさを入れないので、掛け合わせても二重に暗くならない
  intensity: number;
};

export const MOVING_OFF: MovingState = { pan: 0, tilt: 0, color: [0, 0, 0], intensity: 0 };

const rad = (deg: number) => (deg * Math.PI) / 180;

/** bars は演出が始まってからの小節数、i は台の順番、n は台数 */
export function movingAt(effect: MovingEffect, bars: number, i: number, n: number): MovingState {
  const rgb = renderEffect(effect, bars, i, n);
  const intensity = Math.max(...rgb) / 255;
  const color: Rgb = intensity === 0 ? [0, 0, 0] : (rgb.map((v) => Math.round(v / intensity)) as Rgb);

  // 向きは、台ごとの位相のずらし方に使う（right なら左の台から順に遅れる）
  const { k, m } = slotOf(effect.direction, i, n);
  const angle = 2 * Math.PI * (bars * effect.speed - k / m);
  let { pan, tilt } = effect;
  if (effect.motion === "sweep") pan += effect.range * Math.sin(angle);
  else if (effect.motion === "circle") {
    pan += effect.range * Math.cos(angle);
    tilt += effect.range * Math.sin(angle);
  }
  return { pan, tilt, color, intensity };
}

/** pan・tilt（度）から決まる、光の向き（単位ベクトル）。ステージ座標で x が右、y が奥、z が上 */
export function beamDirection(pan: number, tilt: number): [x: number, y: number, z: number] {
  return [Math.sin(rad(tilt)) * Math.sin(rad(pan)), -Math.sin(rad(tilt)) * Math.cos(rad(pan)), -Math.cos(rad(tilt))];
}
