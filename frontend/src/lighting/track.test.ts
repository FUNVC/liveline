import type { Effect, MovingEffect } from "@liveline/shared";
import { describe, expect, it } from "vitest";
import { emptyLanes, splitBeats } from "./editing";
import { beatPosition, compileLanes, compileTrack } from "./track";

const chase: Effect = { envelope: "hold", select: "chase", direction: "right", palette: "single", speed: 1, color: [255, 0, 0], color2: [0, 0, 255], pulseOn: false, pulseSpeed: 4, colorRhythm: 0, brightness: 1 };
const flash: Effect = { envelope: "flash", select: "all", direction: "right", palette: "single", speed: 1, color: [255, 0, 0], color2: [0, 0, 255], pulseOn: false, pulseSpeed: 4, colorRhythm: 0, brightness: 1 };

describe("beatPosition", () => {
  const beats = [1, 2, 4];

  it("最初の拍より前は null、最初の拍ちょうどは 0", () => {
    expect(beatPosition(beats, 0.99)).toBeNull();
    expect(beatPosition(beats, 1)).toBe(0);
  });

  it("拍の間隔が違っても、拍の間を線形に割る", () => {
    expect(beatPosition(beats, 1.5)).toBe(0.5);
    expect(beatPosition(beats, 3)).toBe(1.5);
  });

  it("最後の拍は直前の間隔と同じ長さとみなし、それを過ぎると null", () => {
    expect(beatPosition(beats, 5)).toBe(2.5);
    expect(beatPosition(beats, 5.99)).toBeCloseTo(2.995);
    expect(beatPosition(beats, 6)).toBeNull();
  });

  it("拍が 2 つ未満なら、長さが決まらないので null", () => {
    expect(beatPosition([1], 1)).toBeNull();
    expect(beatPosition([], 1)).toBeNull();
  });
});

describe("compileTrack", () => {
  it("null のマスは消灯", () => {
    const track = compileTrack({ beatsPerBar: 4, beats: [0, 1, 2], steps: splitBeats([chase, null, chase]) });
    expect(track.at(1.5)).toBeNull();
  });

  it("同じ動作が続く拍は 1 つのブロックで、演出の時間（小節数）が途切れずに進む", () => {
    const track = compileTrack({ beatsPerBar: 4, beats: [0, 1, 2, 3], steps: splitBeats([chase, chase, chase, null]) });
    expect(track.at(0.25)?.bars).toBeCloseTo(0.0625);
    expect(track.at(2.5)?.bars).toBeCloseTo(0.625);
  });

  it("動作が変わる拍で、演出の時間を 0 からやり直す", () => {
    const track = compileTrack({ beatsPerBar: 4, beats: [0, 1, 2, 3], steps: splitBeats([chase, chase, flash, flash]) });
    expect(track.at(1.9)?.effect.select).toBe("chase");
    expect(track.at(2)).toEqual({ effect: flash, bars: 0 });
    expect(track.at(3.5)?.bars).toBeCloseTo(0.375);
  });

  it("色が違えば別のブロック。間に消灯の拍があっても別のブロック", () => {
    const blue: Effect = { ...chase, color: [0, 0, 255] };
    const track = compileTrack({ beatsPerBar: 4, beats: [0, 1, 2, 3, 4], steps: splitBeats([chase, blue, null, chase, chase]) });
    expect(track.at(1.5)?.bars).toBeCloseTo(0.125);
    expect(track.at(3.5)?.bars).toBeCloseTo(0.125);
    expect(track.at(4.5)?.bars).toBeCloseTo(0.375);
  });
});

describe("compileLanes", () => {
  it("グループごとに別のレーンを引き、ムービングは向きの設定が変わると演出が最初からになる", () => {
    const moving: MovingEffect = { ...chase, motion: "sweep", pan: 0, tilt: 30, range: 20 };
    const lanes = { ...emptyLanes(8), parLight: splitBeats([chase, null, null, null]), movingLed: splitBeats([moving, moving, { ...moving, pan: 10 }, null]) };
    const tracks = compileLanes({ beats: [0, 1, 2, 3], beatsPerBar: 4, lanes });
    expect(tracks.parLight.at(0.5)?.effect).toBe(chase);
    expect(tracks.panelFx.at(0.5)).toBeNull();
    expect(tracks.movingLed.at(1.5)?.bars).toBeCloseTo(0.375);
    expect(tracks.movingLed.at(2.5)?.bars).toBeCloseTo(0.125);
  });
});
