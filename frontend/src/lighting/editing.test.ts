import type { Effect } from "@textalive/shared";
import { describe, expect, it } from "vitest";
import { barPosition, emptyLightingData, paintRange } from "./editing";

const red: Effect = { name: "solid", speed: 1, color: [255, 0, 0], brightness: 1 };

describe("paintRange", () => {
  it("両端を含めて塗り、元の配列は変えない", () => {
    const steps = [null, null, null, null];
    expect(paintRange(steps, 1, 2, red)).toEqual([null, red, red, null]);
    expect(steps).toEqual([null, null, null, null]);
  });

  it("右から左へなぞっても同じ範囲になる", () => {
    expect(paintRange([null, null, null], 2, 0, red)).toEqual([red, red, red]);
  });

  it("null で塗ると消灯に戻る。範囲が配列の外へはみ出しても、配列の長さは変わらない", () => {
    expect(paintRange([red, red], -3, 9, null)).toEqual([null, null]);
  });
});

describe("barPosition", () => {
  it("小節の 1 拍目より前は小節に属さない", () => {
    expect(barPosition(1, 2, 4)).toBeNull();
  });

  it("1 拍目から数えて、4 拍ごとに小節が変わる", () => {
    expect(barPosition(2, 2, 4)).toEqual({ bar: 1, beat: 0 });
    expect(barPosition(5, 2, 4)).toEqual({ bar: 1, beat: 3 });
    expect(barPosition(6, 2, 4)).toEqual({ bar: 2, beat: 0 });
  });
});

describe("emptyLightingData", () => {
  it("拍と同じ長さのすべて消灯の演出データを作る", () => {
    expect(emptyLightingData("a".repeat(64), [0.5, 1])).toMatchObject({ beats: [0.5, 1], steps: [null, null], firstBarBeat: 0, beatsPerBar: 4 });
  });
});
