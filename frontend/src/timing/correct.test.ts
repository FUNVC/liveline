import { describe, expect, it } from "vitest";
import type { CheckResult } from "@textalive/shared";
import { correctTaps, tapsChanged } from "./correct";

// 0: 「あいう」「え」（フレーズ 0）。タップ対象は 0-0、0-1、0-2 と 0-end
const lyrics = {
  phrases: [{ sung: true, words: [{ chars: ["あ", "い"] }, { chars: ["う"] }, { chars: ["え"] }] }],
};

const vocal = (onsets: number[], segments: [number, number][] = [], forced: Record<string, number> = {}): CheckResult => ({
  onsets: onsets.map((ms) => [ms, 1]),
  segments,
  forced,
});

describe("correctTaps", () => {
  it("打った時刻と立ち上がりの差の中央値を、全部のタップから引く", () => {
    const { latencyMs, taps } = correctTaps(lyrics, { "0-0": 1030, "0-1": 2020, "0-2": 3040 }, vocal([1000, 2000, 3000]));
    expect(latencyMs).toBe(30);
    // 遅れを引いたあとの値が、ちょうど立ち上がりに合う
    expect(taps).toEqual({ "0-0": 1000, "0-1": 2000, "0-2": 3000 });
  });

  it("窓の中の一番近い立ち上がりに合わせる。窓の外の立ち上がりには合わせない", () => {
    // 遅れの中央値は 0。0-0 は 40ms 前、0-1 は 100ms 後の立ち上がり（窓は後ろ 60ms まで）
    const { taps } = correctTaps(lyrics, { "0-0": 1000, "0-1": 2000, "0-2": 3000 }, vocal([960, 1090, 2100, 3000]));
    expect(taps["0-0"]).toBe(960);
    expect(taps["0-1"]).toBe(2000);
  });

  it("窓の中に立ち上がりがなければ動かさず、要確認に出す", () => {
    const { taps, review } = correctTaps(lyrics, { "0-0": 1000, "0-1": 2000 }, vocal([1000]));
    expect(taps["0-1"]).toBe(2000);
    expect(review.map((r) => [r.key, r.reasons])).toEqual([["0-1", ["noOnset"]]]);
  });

  it("補正で前のタップと重なる、または順番が入れ替わるときは、そのタップを動かさない", () => {
    // 0-0 は 1000 に合う。0-1 は 1060 を打ち、一番近い立ち上がりは 1000 だが、0-0 と重なる
    const { taps } = correctTaps(lyrics, { "0-0": 1000, "0-1": 1060, "0-2": 3000 }, vocal([995, 1000, 3000]));
    expect(taps).toEqual({ "0-0": 1000, "0-1": 1060, "0-2": 3000 });
  });

  it("フレーズの終わりは、近くの発声区間の終わりに合わせる", () => {
    const { taps } = correctTaps(lyrics, { "0-0": 1000, "0-end": 3100 }, vocal([1000], [[1000, 3000]]));
    expect(taps["0-end"]).toBe(3000);
    expect(correctTaps(lyrics, { "0-0": 1000, "0-end": 3500 }, vocal([1000], [[1000, 3000]])).taps["0-end"]).toBe(3500);
  });

  describe("要確認", () => {
    it("強制アラインメントの位置と 200ms 以上違う単語が出る。位置がない単語は食い違いでは出ない", () => {
      const { review } = correctTaps(
        lyrics,
        { "0-0": 1000, "0-1": 2000, "0-2": 3000 },
        vocal([1000, 2000, 3000], [], { "0-0": 1150, "0-1": 2200 }),
      );
      expect(review.map((r) => [r.key, r.reasons])).toEqual([["0-1", ["forced"]]]);
    });

    it("補正で 100ms 以上動いたタップが出る", () => {
      // 遅れの中央値が 0 になるよう、ほかの 2 つは立ち上がりにぴったり打っておく
      const { review } = correctTaps(
        { phrases: [{ sung: true, words: [{ chars: ["あ"] }, { chars: ["い"] }, { chars: ["う"] }] }] },
        { "0-0": 1000, "0-1": 2000, "0-2": 3000 },
        { ...vocal([1000, 3000]), onsets: [[1000, 1], [1900, 1], [3000, 1]] },
      );
      // 窓は手前 150ms まで。1900 に合わせると、ちょうど 100ms 動く
      expect(review.map((r) => [r.key, r.reasons])).toEqual([["0-1", ["moved"]]]);
    });

    it("文字のタップは、強制アラインメントの位置があっても食い違いでは出さない", () => {
      const chars = { phrases: [{ sung: true, words: [{ chars: ["き", "ょ", "う"] }] }] };
      const { review } = correctTaps(chars, { "0-0": 1000, "0-0-2": 1500 }, vocal([1000, 1500], [], { "0-0-2": 3000 }));
      expect(review).toEqual([]);
    });
  });
});

describe("tapsChanged", () => {
  it("値かキーが違えば変わったとみなす", () => {
    expect(tapsChanged({ a: 1 }, { a: 1 })).toBe(false);
    expect(tapsChanged({ a: 1 }, { a: 2 })).toBe(true);
    expect(tapsChanged({ a: 1 }, { a: 1, b: 2 })).toBe(true);
    expect(tapsChanged({ a: 1, b: 2 }, { a: 1, c: 2 })).toBe(true);
  });
});
