import { describe, expect, it } from "vitest";
import { fromPhrases, marked, reflow } from "./lyricsText";

const words = (...texts: string[]) => fromPhrases([{ words: texts, blockStart: true }]).phrases[0].words;

describe("reflow", () => {
  it("区切りを外すと単語が結合し、足すと分割する", () => {
    const base = words("未来", "へ", "進む");
    expect(reflow(base, "未来へ|進む")!.map((w) => w.chars.join(""))).toEqual(["未来へ", "進む"]);
    expect(reflow(base, "未|来|へ|進む")!.map((w) => w.chars.join(""))).toEqual(["未", "来", "へ", "進む"]);
  });

  it("区切り以外の文字が変わる編集は受け付けない", () => {
    const base = words("未来", "へ");
    expect(reflow(base, "未来へ進")).toBeNull();
    expect(reflow(base, "未来")).toBeNull();
  });

  it("連続する区切りで空の単語を作らない", () => {
    expect(reflow(words("未来", "へ"), "未来||へ|")!.map((w) => w.chars.join(""))).toEqual(["未来", "へ"]);
  });

  it("位置と文字が同じ単語は読みの上書きを引き継ぎ、変わった単語は消える", () => {
    const base = words("未来", "へ", "進む");
    base[0].reading = "あす";
    base[2].reading = "すすむ";
    const next = reflow(base, "未|来|へ|進む")!;
    expect(next.map((w) => w.reading)).toEqual([undefined, undefined, undefined, "すすむ"]);
    expect(reflow(base, "未来|へ|進む")![0].reading).toBe("あす");
  });

  it("marked と reflow で往復できる", () => {
    const base = words("未来", "へ");
    expect(reflow(base, marked(base))).toEqual(base);
  });
});

describe("fromPhrases", () => {
  it("ブロックの頭の印を引き継ぐ", () => {
    const lyrics = fromPhrases([
      { words: ["あ"], blockStart: true },
      { words: ["い"], blockStart: false },
    ]);
    expect(lyrics.phrases.map((p) => p.blockStart)).toEqual([true, false]);
  });
});
