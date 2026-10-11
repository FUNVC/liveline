// 再生位置から、全グループの光の状態を決める純関数。照明タブ・タイムラインのプレビュー・出力画面で同じものを使う。

import { DEFAULT_OUTPUT_SETTINGS, FIXTURE_IDS, type OutputSettings, type FixtureId, type FixtureSettings, type Rgb } from "@liveline/shared";
import { renderEffect } from "./effects";
import { parOrder } from "./fixtures";
import type { MovingState } from "./moving";
import { GROUP_SIZE, RIG } from "./rig";
import type { Tracks } from "./track";

export type StageState = { parLight: Rgb[]; panelFx: Rgb[]; starLed: Rgb[]; movingLed: MovingState[] };

const BLACK: Rgb = [0, 0, 0];

/** リリックの画面に重ねるパネルFX・スターLED */
export function screenLightsAt(tracks: Tracks, posSec: number, enabled = DEFAULT_OUTPUT_SETTINGS.lightingEnabled): Pick<StageState, "panelFx" | "starLed"> {
  const panel = tracks.panelFx.at(posSec);
  const star = tracks.starLed.at(posSec);
  return {
    panelFx: RIG.panelFx.fixtures.map(({ slot }) => (enabled.panelFx && panel ? renderEffect(panel.effect, panel.bars, slot, GROUP_SIZE.panelFx) : BLACK)),
    starLed: RIG.starLed.fixtures.map((_, i) => (enabled.starLed && star ? renderEffect(star.effect, star.bars, i, GROUP_SIZE.starLed) : BLACK)),
  };
}

/** parLight は FIXTURE_IDS の順。DMX と同じ並び（parOrder）で数え、並びに入らない器具は消灯 */
export function stageAt(tracks: Tracks, posSec: number, fixtures: Record<FixtureId, FixtureSettings>, enabled: OutputSettings["lightingEnabled"] = DEFAULT_OUTPUT_SETTINGS.lightingEnabled): StageState {
  const par = tracks.parLight.at(posSec);
  const order = parOrder(fixtures);
  return {
    ...screenLightsAt(tracks, posSec, enabled),
    parLight: FIXTURE_IDS.map((id) => {
      const i = order.indexOf(id);
      return enabled.parLight && par && i >= 0 ? renderEffect(par.effect, par.bars, i, order.length) : BLACK;
    }),
    movingLed: tracks.movingPath.at(posSec).map((state) => enabled.movingLed ? state : { ...state, intensity: 0 }),
  };
}
