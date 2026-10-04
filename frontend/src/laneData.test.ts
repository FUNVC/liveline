import { describe, expect, it } from "vitest";
import { tapLanes, timingLanes } from "./laneData";

const lyrics = {
  phrases: [
    { sung: true, words: [{ chars: ["あ", "い"] }, { chars: ["う"] }, { chars: ["え"] }] },
    { sung: false, words: [{ chars: ["作", "詞"] }] },
  ],
};

describe("tapLanes", () => {
  it("単語の終わりは次の単語の開始、最後の単語の終わりはフレーズの終わりのタップになる", () => {
    const [phrase, word] = tapLanes(lyrics, { "0-0": 1000, "0-1": 2000, "0-2": 3000, "0-end": 3500 });
    expect(word.blocks.map((b) => [b.text, b.startMs, b.endMs])).toEqual([
      ["あい", 1000, 2000],
      ["う", 2000, 3000],
      ["え", 3000, 3500],
    ]);
    expect(phrase.blocks.map((b) => [b.startMs, b.endMs])).toEqual([[1000, 3500]]);
  });

  it("次の単語がまだ打たれていなければ、開始だけの印になる。打っていない単語は出さない", () => {
    const [phrase, word] = tapLanes(lyrics, { "0-0": 1000, "0-2": 3000 });
    expect(word.blocks.map((b) => [b.text, b.startMs, b.endMs])).toEqual([
      ["あい", 1000, 1000],
      ["え", 3000, 3000],
    ]);
    expect(phrase.blocks.map((b) => [b.startMs, b.endMs])).toEqual([[1000, 1000]]);
  });

  it("フレーズの終わりだけ打ってあれば、フレーズの段にだけ出る", () => {
    const [phrase, word] = tapLanes(lyrics, { "0-end": 3500 });
    expect(word.blocks).toEqual([]);
    expect(phrase.blocks.map((b) => [b.startMs, b.endMs])).toEqual([[3500, 3500]]);
  });
});

describe("timingLanes", () => {
  const timings: [number, number][] = [
    [0, 100], [100, 200], [200, 300], [300, 400], [500, 600], [600, 700],
  ];

  it("フレーズ・単語・文字の 3 段を作る", () => {
    const [phrase, word, char] = timingLanes(lyrics, timings, ["a", "b", "c"]);
    expect(phrase.blocks[0]).toMatchObject({ text: "あいうえ", startMs: 0, endMs: 400 });
    expect(word.blocks.map((b) => b.text)).toEqual(["あい", "う", "え", "作詞"]);
    expect(char.blocks).toHaveLength(6);
  });

  it("onlySung のとき、歌でない行は出さない", () => {
    const [phrase, word] = timingLanes(lyrics, timings, ["a", "b", "c"], { onlySung: true });
    expect(phrase.blocks).toHaveLength(1);
    expect(word.blocks.map((b) => b.text)).toEqual(["あい", "う", "え"]);
  });
});

describe("tapLanes の要確認", () => {
  it("要確認のキーのタップだけに印を付ける", () => {
    const [, word] = tapLanes(lyrics, { "0-0": 1000, "0-1": 2000 }, { low: new Set(["0-1"]) });
    expect(word.blocks.map((b) => [b.text, b.low])).toEqual([["あい", false], ["う", true]]);
  });
});

describe("tapLanes の文字の段", () => {
  it("文字の終わりは次の文字の開始、単語の最後の文字の終わりは単語の終わりになる", () => {
    const chars = { phrases: [{ sung: true, words: [{ chars: ["き", "ょ", "う"] }, { chars: ["と"] }] }] };
    const [, word, char] = tapLanes(chars, { "0-0": 1000, "0-0-2": 1400, "0-1": 2000, "0-end": 2600 });
    expect(word.blocks.map((b) => [b.text, b.startMs, b.endMs])).toEqual([
      ["きょう", 1000, 2000],
      ["と", 2000, 2600],
    ]);
    // 「ょ」は音節の頭ではないので、文字の段に出ない
    expect(char.blocks.map((b) => [b.text, b.startMs, b.endMs, b.range?.from])).toEqual([
      ["き", 1000, 1400, 0],
      ["う", 1400, 2000, 2],
      ["と", 2000, 2600, 3],
    ]);
  });
});
