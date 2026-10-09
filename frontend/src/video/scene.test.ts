import { describe, expect, it } from "vitest";
import { assignScreens, breakLines, chorusIntensity, fitFontSize, phraseLife, scatterLayout, sceneOf, verticalForm, wipeX } from "./scene";
import { IDENTITY, type Alignment, type ChorusSection, type Lyrics, type Timing } from "../shared/model";

const buildScene = (lyrics: Lyrics, timings: Timing[], chorusSections: ChorusSection[], alignment: Alignment) =>
  sceneOf({ lyrics, timings: { confirmed: timings }, chorusSections, alignment })!;

describe("sceneOf", () => {
  const lyrics: Lyrics = {
    phrases: [
      { sung: false, words: [{ chars: ["ク"] }] },
      { sung: true, words: [{ chars: ["あ", "い"] }, { chars: ["う"] }] },
      { sung: true, words: [{ chars: [" "] }] },
      { sung: true, words: [{ chars: ["え"] }] },
    ],
  };
  const timings: Timing[] = [[0, 100], [1000, 1200], [1200, 1400], [1400, 1600], [1600, 1700], [5000, 5200]];

  it("確定値がなければ null", () => {
    expect(sceneOf({ lyrics, timings: undefined, chorusSections: [], alignment: IDENTITY })).toBeNull();
  });

  it("歌でない行と空の行を除き、サビを整列後の時刻で判定する", () => {
    // TextAlive の 4800〜5400 は、×1・+200ms でローカルの 5000〜5600
    const scene = buildScene(lyrics, timings, [{ startMs: 4800, endMs: 5400 }], { offsetMs: 200, scale: 1 });
    expect(scene.phrases.map((p) => p.chars.join(""))).toEqual(["あいう", "え"]);
    expect(scene.phrases.map((p) => p.chorus)).toEqual([false, true]);
    expect(scene.phrases[0]).toMatchObject({ startMs: 1000, endMs: 1600, wordEnds: [2, 3] });
    expect(scene.chorus).toEqual([{ startMs: 5000, endMs: 5600 }]);
  });
});

describe("sceneOf の英単語", () => {
  it("語尾を伸ばした英単語は、頭から 0.5 秒以内に出きる。日本語と、フレーズの終わりは変えない", () => {
    const lyrics: Lyrics = {
      phrases: [{ sung: true, words: [{ chars: ["T", "o", "m"] }, { chars: ["あ"] }] }],
    };
    const timings: Timing[] = [[1000, 1500], [1500, 2000], [2000, 5000], [5000, 5200]];
    const [p] = buildScene(lyrics, timings, [], { offsetMs: 0, scale: 1 }).phrases;
    expect(p.times[0][0]).toBe(1000);
    expect(p.times[2][1]).toBeLessThanOrEqual(1500);
    expect(p.times[3]).toEqual([5000, 5200]);
    expect(p.endMs).toBe(5200);
  });
  it("短い英単語は変えない", () => {
    const lyrics: Lyrics = { phrases: [{ sung: true, words: [{ chars: ["a", "b"] }] }] };
    const timings: Timing[] = [[0, 200], [200, 400]];
    expect(buildScene(lyrics, timings, [], { offsetMs: 0, scale: 1 }).phrases[0].times).toEqual(timings);
  });
});

describe("breakLines", () => {
  it("単語の切れ目で折り返す", () => {
    // 幅 10 の文字 2 つずつの単語が 3 つ、最大幅 50 → 2 単語（40）で折り返す
    const lines = breakLines([10, 10, 10, 10, 10, 10], [2, 4, 6], 50);
    expect(lines).toEqual([
      { from: 0, to: 4, width: 40 },
      { from: 4, to: 6, width: 20 },
    ]);
  });
  it("1 語が最大幅を超えるときは文字の途中で折り返す", () => {
    const lines = breakLines([10, 10, 10, 10, 10], [5], 30);
    expect(lines.map((l) => [l.from, l.to])).toEqual([[0, 3], [3, 5]]);
  });
});

describe("wipeX", () => {
  const line = { from: 0, to: 3, width: 30 };
  const widths = [10, 10, 10];
  const times: Timing[] = [[1000, 1100], [1100, 1300], [1300, 1400]];
  it("歌った文字は幅いっぱい、歌っている文字は途中まで", () => {
    expect(wipeX(line, widths, times, 900)).toBe(0);
    expect(wipeX(line, widths, times, 1200)).toBe(15);
    expect(wipeX(line, widths, times, 5000)).toBe(30);
  });
  it("長さ 0 の文字は、開始時刻を過ぎたら幅いっぱいにする", () => {
    expect(wipeX({ from: 0, to: 1, width: 10 }, [10], [[1000, 1000]], 1000)).toBe(10);
  });
});

describe("phraseLife", () => {
  it("開始の前に登場し、終了のあと退場して消える", () => {
    expect(phraseLife(500, 1000, 2000, 400, 300).visible).toBe(false);
    expect(phraseLife(800, 1000, 2000, 400, 300)).toEqual({ visible: true, inProgress: 0.5, outProgress: 0 });
    expect(phraseLife(2150, 1000, 2000, 400, 300)).toMatchObject({ visible: true, inProgress: 1, outProgress: 0.5 });
    expect(phraseLife(2400, 1000, 2000, 400, 300).visible).toBe(false);
  });
});

describe("chorusIntensity", () => {
  it("サビの中は 1、前後は滑らかに変わり、離れると 0", () => {
    const chorus = [{ startMs: 1000, endMs: 2000 }];
    expect(chorusIntensity(1500, chorus, 400)).toBe(1);
    expect(chorusIntensity(800, chorus, 400)).toBeCloseTo(0.5);
    expect(chorusIntensity(100, chorus, 400)).toBe(0);
  });
});

describe("assignScreens", () => {
  const widths = [10, 10, 10, 10, 10, 10];
  const wordEnds = [2, 4, 6];
  it("画面が 1 つなら全部 0 番", () => {
    const lines = breakLines(widths, wordEnds, 25);
    expect(assignScreens(lines, widths, wordEnds, 1).map((l) => l.screen)).toEqual([0, 0, 0]);
  });
  it("2 行以上なら、前半を左・後半を右の画面に振り分ける", () => {
    const lines = breakLines(widths, wordEnds, 25);
    expect(assignScreens(lines, widths, wordEnds, 2).map((l) => l.screen)).toEqual([0, 0, 1]);
  });
  it("1 行だけなら、単語の切れ目で左右の幅が釣り合うように割る", () => {
    const lines = breakLines(widths, wordEnds, 100);
    expect(assignScreens(lines, widths, wordEnds, 2)).toEqual([
      { line: { from: 0, to: 2, width: 20 }, screen: 0 },
      { line: { from: 2, to: 6, width: 40 }, screen: 1 },
    ]);
  });
  it("単語が 1 つだけなら、文字の途中で割る", () => {
    const lines = breakLines([10, 10, 10, 10], [4], 100);
    expect(assignScreens(lines, [10, 10, 10, 10], [4], 2).map((l) => [l.line.from, l.line.to, l.screen])).toEqual([
      [0, 2, 0],
      [2, 4, 1],
    ]);
  });
  it("1 文字だけなら割れないので左に置く", () => {
    const lines = breakLines([10], [1], 100);
    expect(assignScreens(lines, [10], [1], 2).map((l) => l.screen)).toEqual([0]);
  });
});

describe("fitFontSize", () => {
  // 文字の幅は 1、1 語 2 文字で 5 語
  const phrase = { widths: Array(10).fill(1), heights: Array(10).fill(1), wordEnds: [2, 4, 6, 8, 10] };
  it("1 行が高さに収まる大きさが上限になる", () => {
    const size = fitFontSize("horizontal", { widths: [1], heights: [1], wordEnds: [1] }, { w: 1000, h: 135 }, 1);
    expect(size).toBeCloseTo(100);
  });
  it("幅に収まらないときは、行数が増えても高さに収まる最大の大きさになる", () => {
    const area = { w: 100, h: 270 };
    const size = fitFontSize("horizontal", phrase, area, 1);
    const lines = breakLines(phrase.widths.map((w) => w * size), phrase.wordEnds, area.w);
    expect(lines.length * 1.35 * size).toBeLessThanOrEqual(area.h + 1e-6);
    // 少し大きくすると収まらない
    const bigger = breakLines(phrase.widths.map((w) => w * size * 1.02), phrase.wordEnds, area.w);
    expect(bigger.length * 1.35 * size * 1.02).toBeGreaterThan(area.h);
  });
  it("2 画面なら、行を左右に分けるぶん、1 画面より大きくできる", () => {
    const area = { w: 100, h: 135 };
    expect(fitFontSize("horizontal", phrase, area, 2)).toBeGreaterThan(fitFontSize("horizontal", phrase, area, 1));
  });
  it("縦書きは、列の長さが高さに、列数 × 列の幅が幅に収まる", () => {
    const size = fitFontSize("vertical", phrase, { w: 270, h: 100 }, 1);
    const cols = breakLines(phrase.heights.map((h) => h * size), phrase.wordEnds, 100);
    expect(cols.length * 1.35 * size).toBeLessThanOrEqual(270 + 1e-6);
  });
});

describe("verticalForm", () => {
  it("長音と英字は横に寝かせ、句読点と小書きの仮名は右上に寄せる", () => {
    expect(verticalForm("ー").rotate).toBe(true);
    expect(verticalForm("A").rotate).toBe(true);
    expect(verticalForm("あ")).toEqual({ rotate: false, dx: 0, dy: 0 });
    expect(verticalForm("。")).toMatchObject({ rotate: false, dx: 0.32, dy: -0.32 });
    expect(verticalForm("っ").dx).toBeGreaterThan(0);
  });
});

describe("scatterLayout", () => {
  const word = (chars: number) => ({ horizontal: { w: 100 * chars, h: 100 }, vertical: { w: 100, h: 100 * chars }, chars });
  const area = { w: 1600, h: 900 };
  const rects = (spots: ReturnType<typeof scatterLayout>, words: ReturnType<typeof word>[]) =>
    spots.map((s, k) => {
      const box = s.vertical ? words[k].vertical : words[k].horizontal;
      return { x: s.x, y: s.y, w: box.w * s.scale, h: box.h * s.scale };
    });

  it("どの単語も範囲からはみ出さず、余裕があれば重ならない", () => {
    const words = [word(3), word(2), word(4), word(1)];
    for (let seed = 0; seed < 50; seed++) {
      const placed = rects(scatterLayout(words, area, seed), words);
      for (const r of placed) {
        expect(Math.abs(r.x) + r.w / 2).toBeLessThanOrEqual(area.w / 2 + 1e-6);
        expect(Math.abs(r.y) + r.h / 2).toBeLessThanOrEqual(area.h / 2 + 1e-6);
      }
      placed.forEach((a, i) =>
        placed.slice(i + 1).forEach((b) => {
          const apart = Math.abs(a.x - b.x) * 2 >= a.w + b.w || Math.abs(a.y - b.y) * 2 >= a.h + b.h;
          expect(apart).toBe(true);
        }),
      );
    }
  });

  it("範囲より長い単語は、範囲に収まるまで縮める", () => {
    const [spot] = scatterLayout([word(30)], area, 1);
    expect(100 * 30 * spot.scale).toBeLessThanOrEqual(area.w);
  });

  it("1 文字の単語は縦にしない。空白だけの単語は置かない", () => {
    for (let seed = 0; seed < 50; seed++) {
      const [one, blank] = scatterLayout([word(1), word(0)], area, seed);
      expect(one.vertical).toBe(false);
      expect(blank).toEqual({ x: 0, y: 0, scale: 1, vertical: false });
    }
  });
});
