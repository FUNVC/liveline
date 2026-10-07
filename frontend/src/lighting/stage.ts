// 再生位置から、全グループの光の状態を決める純関数。照明タブ・タイムラインのプレビュー・出力画面で同じものを使う。

import type { Rgb } from "@liveline/shared";
import { renderEffect } from "./effects";
import { movingAt, MOVING_OFF, type MovingState } from "./moving";
import { GROUP_SIZE, RIG } from "./rig";
import type { Tracks } from "./track";

export type StageState = { parLight: Rgb[]; panelFx: Rgb[]; starLed: Rgb[]; movingLed: MovingState[] };

const BLACK: Rgb = [0, 0, 0];

export function stageAt(tracks: Tracks, posSec: number): StageState {
  const par = tracks.parLight.at(posSec);
  const panel = tracks.panelFx.at(posSec);
  const star = tracks.starLed.at(posSec);
  const moving = tracks.movingLed.at(posSec);
  return {
    parLight: Array.from({ length: GROUP_SIZE.parLight }, (_, i) => (par ? renderEffect(par.effect, par.bars, i, GROUP_SIZE.parLight) : BLACK)),
    panelFx: RIG.panelFx.fixtures.map(({ slot }) => (panel ? renderEffect(panel.effect, panel.bars, slot, GROUP_SIZE.panelFx) : BLACK)),
    starLed: RIG.starLed.fixtures.map((_, i) => (star ? renderEffect(star.effect, star.bars, i, GROUP_SIZE.starLed) : BLACK)),
    movingLed: RIG.movingLed.fixtures.map((_, i) => (moving ? movingAt(moving.effect, moving.bars, i, GROUP_SIZE.movingLed) : MOVING_OFF)),
  };
}
