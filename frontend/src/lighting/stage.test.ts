import { DEFAULT_OUTPUT_SETTINGS, LIGHT_GROUPS, type Effect } from "@liveline/shared";
import { describe, expect, it } from "vitest";
import { emptyLanes, splitBeats } from "./editing";
import { composeFrame } from "./frame";
import { stageAt } from "./stage";
import { compileLanes } from "./track";

// 並び順で色が変わる演出
const rainbow: Effect = { envelope: "hold", select: "all", direction: "right", palette: "rainbow", speed: 0, color: [255, 0, 0], color2: [0, 0, 255], pulseOn: false, pulseSpeed: 4, colorRhythm: 0, brightness: 1 };
const beats = [0, 1, 2];
const tracks = compileLanes({ beats, beatsPerBar: 4, lanes: { ...emptyLanes(beats.length * 2), parLight: splitBeats([rainbow, rainbow, rainbow]) } });

describe("stageAt の LEDパーライト", () => {
  it("一部の器具だけにアドレスを入れたとき、DMX と同じ色を出し、アドレスのない器具は消灯", () => {
    const address = (n: number) => ({ address: n, delayMs: 0, fadeMs: 0 });
    const fixtures = { ...DEFAULT_OUTPUT_SETTINGS.fixtures, a: address(1), b: address(5), c: address(9), d: address(13) };
    const stage = stageAt(tracks, 0.5, fixtures);
    const frame = composeFrame(fixtures, { kind: "track", track: tracks.parLight }, 0.5);
    [1, 5, 9, 13].forEach((addr, i) => expect(stage.parLight[i]).toEqual([...frame.slice(addr, addr + 3)]));
    expect(stage.parLight.slice(4)).toEqual([[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]]);
  });

  it("1 台もアドレスがなければ、全台で数える", () => {
    const stage = stageAt(tracks, 0.5, DEFAULT_OUTPUT_SETTINGS.fixtures);
    expect(new Set(stage.parLight.map(String)).size).toBe(8);
  });
});


describe("ライトのオン・オフ", () => {
  const steps = splitBeats([rainbow, rainbow, rainbow]);
  const allTracks = compileLanes({ beats, beatsPerBar: 4, lanes: {
    parLight: steps, panelFx: steps, starLed: steps,
    movingLed: steps.map((effect) => effect && ({ ...effect, motion: "fixed", pan: 0, tilt: 0, range: 0 })),
  } });

  it.each(LIGHT_GROUPS)("%s だけを消灯し、ほかのライトは保つ", (group) => {
    const before = stageAt(allTracks, 0.5, DEFAULT_OUTPUT_SETTINGS.fixtures);
    const after = stageAt(allTracks, 0.5, DEFAULT_OUTPUT_SETTINGS.fixtures, { ...DEFAULT_OUTPUT_SETTINGS.lightingEnabled, [group]: false });
    for (const other of LIGHT_GROUPS) {
      if (other !== group) expect(after[other]).toEqual(before[other]);
    }
    if (group === "movingLed") {
      expect(before.movingLed.some((state) => state.intensity > 0)).toBe(true);
      expect(after.movingLed.every((state) => state.intensity === 0)).toBe(true);
    } else {
      expect(before[group].some((rgb) => rgb.some((v) => v > 0))).toBe(true);
      expect(after[group].every((rgb) => rgb.every((v) => v === 0))).toBe(true);
    }
  });
});
