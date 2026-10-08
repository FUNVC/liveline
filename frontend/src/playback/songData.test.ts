import { describe, expect, it } from "vitest";
import type { Lyrics } from "../shared/model";
import { phraseBlocks } from "./songData";

const lyrics: Lyrics = {
  phrases: [
    { sung: true, words: [{ chars: ["あ", "い"] }, { chars: ["う"] }] },
    { sung: false, words: [{ chars: ["え"] }] },
  ],
};
const confirmed: [number, number][] = [[100, 200], [200, 300], [300, 400], [1000, 1500]];

describe("phraseBlocks", () => {
  it("フレーズごとに、先頭の文字の開始から最後の文字の終了までのブロックにする", () => {
    expect(phraseBlocks(lyrics, confirmed)).toEqual([
      { text: "あいう", startMs: 100, endMs: 400, sung: true },
      { text: "え", startMs: 1000, endMs: 1500, sung: false },
    ]);
  });

  it("歌詞かタイミングがなければ空", () => {
    expect(phraseBlocks(undefined, confirmed)).toEqual([]);
    expect(phraseBlocks(lyrics, undefined)).toEqual([]);
  });
});
