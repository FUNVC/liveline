import { describe, expect, it } from "vitest";
import { fromPhrases, marked, mergePhrase, reflow, editPhrase, splitPhrase } from "./lyricsText";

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

describe("splitPhrase", () => {
  const lyrics = {
    phrases: [
      { sung: true, blockStart: true, words: words("a", "b", "c") },
      { sung: true, words: words("d") },
    ],
  };

  it("単語の手前で分け、後ろ側は頭にならない", () => {
    const { lyrics: next } = splitPhrase(lyrics, {}, 0, 1);
    expect(next.phrases.map((p) => p.words.map((w) => w.chars.join("")))).toEqual([["a"], ["b", "c"], ["d"]]);
    expect(next.phrases.map((p) => p.blockStart)).toEqual([true, false, undefined]);
  });

  it("打ったタイミングのキーを、分けた後の番号に付け替える", () => {
    const taps = { "0-0": 1, "0-1": 2, "0-2-1": 3, "0-end": 4, "1-0": 5 };
    expect(splitPhrase(lyrics, taps, 0, 1).taps).toEqual({ "0-0": 1, "1-0": 2, "1-1-1": 3, "1-end": 4, "2-0": 5 });
  });
});

describe("mergePhrase", () => {
  it("分割の逆になり、打ったタイミングのキーも元に戻る", () => {
    const lyrics = { phrases: [{ sung: true, blockStart: true, words: words("a", "b", "c") }, { sung: true, words: words("d") }] };
    const taps = { "0-0": 1, "0-1": 2, "0-2-1": 3, "0-end": 4, "1-0": 5 };
    const split = splitPhrase(lyrics, taps, 0, 1);
    const merged = mergePhrase(split.lyrics, split.taps, 0);
    expect(merged.lyrics.phrases.map((p) => p.words.length)).toEqual([3, 1]);
    // 前側の終わりのタップは、結合すると後ろ側の終わりに置き換わる
    expect(merged.taps).toEqual(taps);
  });
});

describe("editPhrase", () => {
  const lyrics = {
    phrases: [
      { sung: true, words: words("a", "bc", "d") },
      { sung: true, words: words("e") },
      { sung: true, words: words("f") },
    ],
  };
  // 文字順: a b c d e f
  const timings = {
    original: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6]] as [number, number][],
    confirmed: [[10, 11], [11, 12], [12, 13], [13, 14], [14, 15], [15, 16]] as [number, number][],
  };
  const texts = (r: NonNullable<ReturnType<typeof editPhrase>>, pi: number) =>
    r.lyrics.phrases[pi].words.map((w) => w.chars.join(""));

  it("消した文字のタイミングを抜き、このフレーズの taps を捨てる", () => {
    const taps = { "0-0": 1, "0-end": 2, "1-0": 3 };
    const next = editPhrase(lyrics, timings, taps, 0, "a|b|d")!;
    expect(texts(next, 0)).toEqual(["a", "b", "d"]);
    expect(next.timings!.confirmed).toEqual([[10, 11], [11, 12], [13, 14], [14, 15], [15, 16]]);
    expect(next.timings!.original).toEqual([[0, 1], [1, 2], [3, 4], [4, 5], [5, 6]]);
    expect(next.taps).toEqual({ "1-0": 3 });
  });

  it("単語の途中を消すと、残りの文字がその単語になる", () => {
    expect(texts(editPhrase(lyrics, timings, {}, 0, "a|c|d")!, 0)).toEqual(["a", "c", "d"]);
  });

  it("消した単語がなくなる", () => {
    expect(texts(editPhrase(lyrics, timings, {}, 0, "a|d")!, 0)).toEqual(["a", "d"]);
  });

  it("区切りだけの編集はタイミングを変えない", () => {
    const next = editPhrase(lyrics, timings, {}, 0, "abc|d")!;
    expect(texts(next, 0)).toEqual(["abc", "d"]);
    expect(next.timings).toEqual(timings);
  });

  it("文字を足す・書き換える編集は受け付けない", () => {
    expect(editPhrase(lyrics, timings, {}, 0, "a|bc|dx")).toBeNull();
    expect(editPhrase(lyrics, timings, {}, 0, "x|bc|d")).toBeNull();
  });

  it("同じ行の貼り付けのように、前後の共通部分が重なる追加も受け付けない", () => {
    expect(editPhrase(lyrics, timings, {}, 0, "a|bc|da|bc|d")).toBeNull();
    expect(editPhrase(lyrics, timings, {}, 0, "a|bc|dd")).toBeNull();
  });

  it("全部消すとフレーズごと消え、後ろのフレーズの taps の番号を詰める", () => {
    const taps = { "0-0": 1, "1-0": 2, "1-end": 3, "2-0": 4 };
    const next = editPhrase(lyrics, timings, taps, 1, "")!;
    expect(next.lyrics.phrases.length).toBe(2);
    expect(next.timings!.confirmed).toEqual([[10, 11], [11, 12], [12, 13], [13, 14], [15, 16]]);
    expect(next.taps).toEqual({ "0-0": 1, "1-0": 4 });
  });

  it("タイミングを持たない歌詞は、歌詞と taps だけ直す", () => {
    expect(editPhrase(lyrics, undefined, {}, 0, "a|d")!.timings).toBeUndefined();
  });
});
