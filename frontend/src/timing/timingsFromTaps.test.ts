import { describe, expect, it } from "vitest";
import { tapsFromTimings, timingsAfterTaps, timingsFromTaps } from "./timingsFromTaps";

describe("timingsFromTaps", () => {
  it("単語の終わりは次の単語の開始、フレーズの最後の単語はフレーズの終わりになる", () => {
    const lyrics = { phrases: [{ sung: true, words: [{ chars: ["あ"] }, { chars: ["い"] }] }] };
    const { timings } = timingsFromTaps(lyrics, { "0-0": 1000, "0-1": 2000, "0-end": 3000 });
    expect(timings).toEqual([[1000, 2000], [2000, 3000]]);
  });

  it("打っていない小さいかな・促音・記号は、前の文字の範囲に入る。小さいかなは軽く、記号は長さを持たない", () => {
    const lyrics = { phrases: [{ sung: true, words: [{ chars: ["き", "ょ", "う", "!"] }, { chars: ["と"] }] }] };
    const { timings } = timingsFromTaps(lyrics, { "0-0": 1000, "0-0-2": 1130, "0-1": 2000, "0-end": 3000 });
    // 「き」と「ょ」で 1000〜1130 を 1 : 0.3 に分ける
    expect(timings[0]).toEqual([1000, 1100]);
    expect(timings[1]).toEqual([1100, 1130]);
    expect(timings[2]).toEqual([1130, 2000]);
    expect(timings[3]).toEqual([2000, 2000]);
  });

  it("打っていない単語は、前後に打った単語の間を文字数で分け、数を返す", () => {
    const lyrics = {
      phrases: [{ sung: true, words: [{ chars: ["あ"] }, { chars: ["い", "う", "え"] }, { chars: ["お"] }] }],
    };
    const { timings, untappedWords } = timingsFromTaps(lyrics, { "0-0": 1000, "0-2": 5000, "0-end": 6000 });
    expect(timings.map(([s]) => s)).toEqual([1000, 2000, 3000, 4000, 5000]);
    expect(untappedWords).toBe(1);
  });

  it("歌でない行は、直前の終わりに長さ 0 で置く。全体で開始が逆転しない", () => {
    const lyrics = {
      phrases: [
        { sung: false, words: [{ chars: ["作"] }] },
        { sung: true, words: [{ chars: ["あ"] }] },
        { sung: false, words: [{ chars: ["詞"] }] },
        { sung: true, words: [{ chars: ["い"] }] },
      ],
    };
    // 2 つ目のフレーズの終わりを、次のフレーズの開始より後に打ってしまった
    const { timings } = timingsFromTaps(lyrics, { "1-0": 1000, "1-end": 3000, "3-0": 2500, "3-end": 4000 });
    expect(timings[0]).toEqual([0, 0]);
    expect(timings[2]).toEqual([3000, 3000]);
    const starts = timings.map(([s]) => s);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
  });
});

describe("timingsAfterTaps", () => {
  const lyrics = { phrases: [{ sung: true, words: [{ chars: ["あ"] }, { chars: ["い"] }, { chars: ["う"] }] }] };

  it("確定値がないときは、タップから全部作る", () => {
    const result = timingsAfterTaps(lyrics, undefined, {}, { "0-0": 1000, "0-1": 2000, "0-2": 3000, "0-end": 4000 });
    expect(result?.confirmed).toEqual([[1000, 2000], [2000, 3000], [3000, 4000]]);
  });

  it("打ち直した単語の範囲だけが変わり、ほかの手直しは残る", () => {
    const before = { "0-0": 1000, "0-1": 2000, "0-2": 3000, "0-end": 4000 };
    const confirmed: [number, number][] = [[1000, 2000], [2000, 3000], [3100, 4500]];
    const result = timingsAfterTaps(lyrics, { confirmed }, before, { ...before, "0-1": 2200 });
    expect(result?.confirmed).toEqual([[1000, 2200], [2200, 3000], [3100, 4500]]);
  });

  it("原本がある歌詞は、打った範囲の外の確定値を変えない", () => {
    const original: [number, number][] = [[0, 10], [10, 20], [20, 30]];
    const confirmed: [number, number][] = [[100, 200], [200, 300], [300, 400]];
    const result = timingsAfterTaps(lyrics, { original, confirmed }, {}, { "0-1": 250, "0-2": 350 });
    expect(result?.confirmed).toEqual([[100, 200], [250, 350], [300, 400]]);
  });

  it("タップが全部なくなると、タップだけで作った確定値は捨て、原本がある確定値は残す", () => {
    const confirmed: [number, number][] = [[100, 200], [200, 300], [300, 400]];
    expect(timingsAfterTaps(lyrics, { confirmed }, { "0-0": 100 }, {})).toBeUndefined();
    const withOriginal = { original: confirmed, confirmed };
    expect(timingsAfterTaps(lyrics, withOriginal, { "0-0": 100 }, {})).toBe(withOriginal);
  });
});

describe("tapsFromTimings", () => {
  const lyrics = { phrases: [{ sung: true, words: [{ chars: ["あ"] }, { chars: ["い"] }] }] };

  it("打ってある対象だけを、確定値の開始とフレーズの終わり（最後の文字の終了）に揃える", () => {
    const taps = { "0-0": 1000, "0-end": 3000 };
    const confirmed: [number, number][] = [[1100, 2000], [2000, 3300]];
    expect(tapsFromTimings(lyrics, taps, confirmed)).toEqual({ "0-0": 1100, "0-end": 3300 });
  });
});
