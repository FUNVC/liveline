import { describe, expect, it } from "vitest";
import { buildPlan, rangeFor, songIndexAt } from "./timeline";

const song = (durationSec: number) => ({
  itemId: "i",
  songId: "s",
  name: "n",
  audioUrl: "",
  lyricUrl: "",
  motionUrl: "",
  motionLit: false,
  lyricOffsetSec: 0,
  motionOffsetSec: 0,
  lightingUrl: "",
  durationSec,
});

describe("buildPlan", () => {
  it("曲を隙間なく並べる", () => {
    const plan = buildPlan([song(100), song(200), song(50)]);
    expect(plan.songs.map((s) => s.startSec)).toEqual([0, 100, 300]);
    expect(plan.totalSec).toBe(350);
  });
});

describe("rangeFor", () => {
  const plan = buildPlan([song(100), song(200), song(50)]);

  it("通しは指定曲から最後まで", () => {
    expect(rangeFor(plan, "live", 1)).toEqual({ startSec: 100, endSec: 350, firstIndex: 1 });
  });

  it("リハーサルは指定曲だけ", () => {
    expect(rangeFor(plan, "rehearsal", 1)).toEqual({ startSec: 100, endSec: 300, firstIndex: 1 });
  });
});

describe("songIndexAt", () => {
  const spans = buildPlan([song(100), song(200)]).songs;

  it("曲の境目は次の曲に入る", () => {
    expect(songIndexAt(spans, 99.99)).toBe(0);
    expect(songIndexAt(spans, 100)).toBe(1);
  });

  it("範囲外は先頭か末尾の曲", () => {
    expect(songIndexAt(spans, -1)).toBe(0);
    expect(songIndexAt(spans, 999)).toBe(1);
  });
});
