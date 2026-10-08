import { describe, expect, it } from "vitest";
import { chorusOf, inChorus, mergeChorus, normalize, retarget, songUrlFrom, spans, applyAlignment, IDENTITY, tapTargets, addChorus, removeChorusAt } from "./model";

const ch = (char: string, startTime: number, endTime: number) => ({ char, startTime, endTime });

const entry = {
  analysis: {
    segments: [
      { chorus: false, startTime: 0, endTime: 1000 },
      { chorus: true, startTime: 5000, endTime: 9000 },
      { chorus: true, startTime: 8930, endTime: 12000 },
    ],
  },
  lyrics: {
    phrases: [
      {
        words: [
          { characters: [ch("今", 100, 200)] },
          { characters: [ch("き", 200, 300), ch("み", 300, 400), ch("？", 400, 400)] },
        ],
      },
      { words: [{ characters: [ch("A", 1000, 1100), ch(" ", 1100, 1150)] }] },
    ],
  },
};

describe("normalize", () => {
  it("句読点・空白を含むすべての文字のタイミングを、原本の値のまま取り込む", () => {
    const { lyrics, original } = normalize(entry);
    expect(lyrics.phrases[0].words[1].chars).toEqual(["き", "み", "？"]);
    expect(original).toEqual([[100, 200], [200, 300], [300, 400], [400, 400], [1000, 1100], [1100, 1150]]);
  });

  it("サビ区間は重なりも含めてそのまま保存し、歌詞の階層とは独立している", () => {
    const { chorusSections, lyrics } = normalize(entry);
    expect(chorusSections).toEqual([
      { startMs: 5000, endMs: 9000 },
      { startMs: 8930, endMs: 12000 },
    ]);
    expect(lyrics.phrases).toHaveLength(2);
  });

  it("文字のない単語と、単語のないフレーズは除く", () => {
    const { lyrics, original } = normalize({
      lyrics: {
        phrases: [
          { words: [] },
          { words: [{ characters: [] }, { characters: [ch("あ", 0, 100)] }, { characters: [] }] },
          { words: [{ characters: [] }] },
          { words: [{ characters: [ch("い", 200, 300)] }] },
        ],
      },
    });
    expect(lyrics.phrases.map((p) => p.words.map((w) => w.chars))).toEqual([[["あ"]], [["い"]]]);
    expect(original).toEqual([[0, 100], [200, 300]]);
  });

  it("歌詞がない JSON と、文字が 1 つもない JSON と、整数でない時刻は取り込めない", () => {
    expect(() => normalize({ lyrics: { phrases: [{ words: [{ characters: [] }] }] } })).toThrow();
    expect(() => normalize({})).toThrow();
    expect(() => normalize({ lyrics: { phrases: [{ words: [{ characters: [ch("あ", 0.5, 1)] }] }] } })).toThrow();
  });
});

describe("spans", () => {
  it("単語とフレーズの範囲を、子の文字から計算する", () => {
    const { lyrics, original } = normalize(entry);
    const [p0, p1] = spans(lyrics, original);
    expect(p0.words[1]).toMatchObject({ key: "0-1", text: "きみ？", startMs: 200, endMs: 400 });
    expect(p0).toMatchObject({ startMs: 100, endMs: 400 });
    expect(p1).toMatchObject({ startMs: 1000, endMs: 1150 });
  });
});

describe("整列", () => {
  it("オフセットと伸縮率を適用する", () => {
    expect(applyAlignment({ offsetMs: 226, scale: 1.0305 }, 7790)).toBe(8254);
  });

  it("整列を変えると、手で直した値も同じだけ動き、元に戻せる", () => {
    const edited: [number, number][] = [[1234, 1500]]; // 手で直した値
    const moved = retarget(edited, IDENTITY, { offsetMs: 500, scale: 1.03 });
    expect(moved[0][0]).toBe(Math.round(1234 * 1.03 + 500));
    expect(retarget(moved, { offsetMs: 500, scale: 1.03 }, IDENTITY)).toEqual(edited);
  });
});

describe("songUrlFrom", () => {
  it("textalive.jp の曲ページ URL を piapro の URL に直す", () => {
    expect(songUrlFrom("https://textalive.jp/songs/piapro.jp%2Ft%2FHxk-%2F20170615183922")).toBe(
      "https://piapro.jp/t/Hxk-/20170615183922",
    );
  });

  it("piapro の URL はそのまま通し、URL でない文字列は拒否する", () => {
    expect(songUrlFrom(" https://piapro.jp/t/ngJd/20230128200405 ")).toBe("https://piapro.jp/t/ngJd/20230128200405");
    expect(() => songUrlFrom("hello")).toThrow();
  });
});

describe("chorusOf と inChorus", () => {
  it("サビ区間を整列後のローカル時刻に直して重なりをまとめ、開始は含み終了は含まない", () => {
    const chorus = chorusOf({
      chorusSections: [
        { startMs: 5000, endMs: 9000 },
        { startMs: 8930, endMs: 12000 },
      ],
      alignment: { offsetMs: 100, scale: 1 },
    });
    expect(chorus).toEqual([{ startMs: 5100, endMs: 12100 }]);
    expect([5099, 5100, 12099, 12100].map((ms) => inChorus(chorus, ms))).toEqual([false, true, true, false]);
  });

  it("サビ区間がない楽曲は、どこもサビでない", () => {
    expect(inChorus(chorusOf({ alignment: IDENTITY }), 0)).toBe(false);
  });
});

describe("mergeChorus", () => {
  it("重なる区間と接する区間をまとめ、離れた区間は分けたままにする", () => {
    expect(
      mergeChorus([
        { startMs: 84130, endMs: 98750 },
        { startMs: 69580, endMs: 84200 },
        { startMs: 171400, endMs: 186020 },
      ]),
    ).toEqual([
      { startMs: 69580, endMs: 98750 },
      { startMs: 171400, endMs: 186020 },
    ]);
  });
});

describe("tapTargets", () => {
  it("歌でない行と、記号だけの単語を除く", () => {
    const lyrics = {
      phrases: [
        { sung: false, words: [{ chars: ["作", "詞"] }] },
        { sung: true, words: [{ chars: ["未", "来"] }, { chars: ["!"] }, { chars: ["へ", " "] }] },
      ],
    };
    expect(tapTargets(lyrics).map((t) => t.key)).toEqual(["1-0", "1-2"]);
  });
});

describe("サビ区間の追加と削除", () => {
  it("ローカル時刻で付けた区間を、整列の分だけ戻して保存する", () => {
    const a = { offsetMs: 1000, scale: 2 };
    const [added] = addChorus([], a, 3000, 5000);
    expect(added).toEqual({ startMs: 1000, endMs: 2000 });
    expect(applyAlignment(a, added.startMs)).toBe(3000);
  });

  it("画面上でつながっているサビは、まとめて消える。ほかのサビは残る", () => {
    const sections = [
      { startMs: 5000, endMs: 9000 },
      { startMs: 8930, endMs: 12000 },
      { startMs: 20000, endMs: 25000 },
    ];
    expect(removeChorusAt(sections, IDENTITY, 6000)).toEqual([{ startMs: 20000, endMs: 25000 }]);
    expect(removeChorusAt(sections, IDENTITY, 15000)).toEqual(sections);
  });
});

describe("tapTargets のフレーズの終わり", () => {
  it("withEnds のとき、打つ対象のあるフレーズの最後に終わりの対象が入る", () => {
    const lyrics = {
      phrases: [
        { sung: true, words: [{ chars: ["未", "来"] }, { chars: ["!"] }] },
        { sung: true, words: [{ chars: ["?"] }] },
        { sung: false, words: [{ chars: ["作", "詞"] }] },
      ],
    };
    expect(tapTargets(lyrics, { ends: true }).map((t) => [t.key, t.kind])).toEqual([
      ["0-0", "word"],
      ["0-end", "end"],
    ]);
    expect(tapTargets(lyrics).map((t) => t.key)).toEqual(["0-0"]);
  });
});

describe("tapTargets を文字ごとにする", () => {
  const lyrics = {
    phrases: [
      {
        sung: true,
        words: [
          { chars: ["き", "ょ", "う", "と"] }, // 「ょ」は音節の頭ではない
          { chars: ["Y", "o", "u"] }, // 英数字の単語は頭だけ
          { chars: ["L", "o", "v", "e", "\u3000"] }, // 末尾が全角スペースでも英単語として扱う
          { chars: ["あ", "ー", "っ", "!"] }, // 長音・促音・記号は対象にしない
          { chars: ["「", "愛", "」"] }, // 単語の頭が記号でも、最初の音節の文字が単語の開始
        ],
      },
    ],
  };

  it("音節の頭になる文字だけを対象にし、最初の文字のキーは単語と同じにする", () => {
    const targets = tapTargets(lyrics, { chars: true });
    expect(targets.map((t) => [t.key, t.text])).toEqual([
      ["0-0", "き"],
      ["0-0-2", "う"],
      ["0-0-3", "と"],
      ["0-1", "You"],
      ["0-2", "Love\u3000"],
      ["0-3", "あ"],
      ["0-4", "愛"],
    ]);
    expect(targets.filter((t) => t.word === "きょうと").map((t) => t.charIndex)).toEqual([0, 2, 3]);
  });

  it("単語の開始と、単語の中の文字を種類で見分け、単語の番号と単語の中の文字番号を持つ", () => {
    const targets = tapTargets(lyrics, { chars: true });
    expect(targets.map((t) => [t.kind, t.wordIndex, t.charIndex])).toEqual([
      ["word", 0, 0],
      ["char", 0, 2],
      ["char", 0, 3],
      ["word", 1, 0],
      ["word", 2, 0],
      ["word", 3, 0],
      // 頭の記号を飛ばした、最初の音節の文字
      ["word", 4, 1],
    ]);
  });
});
