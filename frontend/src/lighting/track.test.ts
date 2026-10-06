import type { Effect } from "@textalive/shared";
import { describe, expect, it } from "vitest";
import { beatPosition, compileTrack } from "./track";

const chase: Effect = { pattern: "chase", direction: "right", palette: "single", speed: 1, color: [255, 0, 0], brightness: 1 };
const flash: Effect = { pattern: "flash", direction: "right", palette: "single", speed: 1, color: [255, 0, 0], brightness: 1 };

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
  it("null の拍は消灯", () => {
    const track = compileTrack({ beatsPerBar: 4, beats: [0, 1, 2], steps: [chase, null, chase] });
    expect(track.at(1.5)).toBeNull();
  });

  it("同じ動作が続く拍は 1 つのブロックで、演出の時間（小節数）が途切れずに進む", () => {
    const track = compileTrack({ beatsPerBar: 4, beats: [0, 1, 2, 3], steps: [chase, chase, chase, null] });
    expect(track.at(0.25)?.bars).toBeCloseTo(0.0625);
    expect(track.at(2.5)?.bars).toBeCloseTo(0.625);
  });

  it("動作が変わる拍で、演出の時間を 0 からやり直す", () => {
    const track = compileTrack({ beatsPerBar: 4, beats: [0, 1, 2, 3], steps: [chase, chase, flash, flash] });
    expect(track.at(1.9)?.effect.pattern).toBe("chase");
    expect(track.at(2)).toEqual({ effect: flash, bars: 0 });
    expect(track.at(3.5)?.bars).toBeCloseTo(0.375);
  });

  it("色が違えば別のブロック。間に消灯の拍があっても別のブロック", () => {
    const blue: Effect = { ...chase, color: [0, 0, 255] };
    const track = compileTrack({ beatsPerBar: 4, beats: [0, 1, 2, 3, 4], steps: [chase, blue, null, chase, chase] });
    expect(track.at(1.5)?.bars).toBeCloseTo(0.125);
    expect(track.at(3.5)?.bars).toBeCloseTo(0.125);
    expect(track.at(4.5)?.bars).toBeCloseTo(0.375);
  });
});
