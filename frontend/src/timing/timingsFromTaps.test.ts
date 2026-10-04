import { describe, expect, it } from "vitest";
import { timingsFromTaps } from "./timingsFromTaps";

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
