import { DEFAULT_LIVE_SETTINGS, DEFAULT_OUTPUT_SETTINGS } from "@liveline/shared";
import { describe, expect, it } from "vitest";
import { buildOutputState } from "./protocol";
import type { SessionState } from "./session";
import { buildPlan } from "./timeline";

const plan = buildPlan([{ itemId: "i", songId: "s", name: "n", audioUrl: "a", lyricUrl: "l", motionUrl: "m", motionLit: false, lyricOffsetSec: 0.5, motionOffsetSec: -1, lightingUrl: "li", durationSec: 10 }]);
const session = (patch: Partial<SessionState>): SessionState => ({
  status: "standby",
  mode: null,
  range: null,
  anchor: null,
  posSec: 0,
  endedAtEpochMs: null,
  fatalReason: null,
  ...patch,
});
const build = (s: SessionState) =>
  buildOutputState(s, plan, DEFAULT_LIVE_SETTINGS, DEFAULT_LIVE_SETTINGS.images, DEFAULT_OUTPUT_SETTINGS, null);

describe("buildOutputState", () => {
  it("照明のオン・オフを出力ウィンドウへ渡す", () => {
    const outputs = { ...DEFAULT_OUTPUT_SETTINGS, lightingEnabled: { parLight: false, panelFx: false, starLed: true, movingLed: false } };
    expect(buildOutputState(session({}), plan, DEFAULT_LIVE_SETTINGS, DEFAULT_LIVE_SETTINGS.images, outputs, null).lightingEnabled).toEqual(outputs.lightingEnabled);
  });

  it("致命的なエラーで止まったときは一時停止と同じ表示にする", () => {
    expect(build(session({ status: "fatal", posSec: 4 }))).toMatchObject({ phase: "paused", posSec: 4 });
  });

  it("音源の URL は出力に渡さない", () => {
    expect(build(session({})).songs).toEqual([{ startSec: 0, durationSec: 10, lyricUrl: "l", motionUrl: "m", lyricOffsetSec: 0.5, motionOffsetSec: -1, lightingUrl: "li" }]);
  });
});
