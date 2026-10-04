import { describe, expect, it } from "vitest";
import { videoSize } from "../shared/presets";
import { breakLines, buildScene, chorusIntensity, phraseLife, wipeX } from "./scene";
import type { Lyrics, Timing } from "../shared/model";

describe("buildScene", () => {
  const lyrics: Lyrics = {
    phrases: [
      { sung: false, words: [{ chars: ["ク"] }] },
      { sung: true, words: [{ chars: ["あ", "い"] }, { chars: ["う"] }] },
      { sung: true, words: [{ chars: [" "] }] },
      { sung: true, words: [{ chars: ["え"] }] },
    ],
  };
  const timings: Timing[] = [[0, 100], [1000, 1200], [1200, 1400], [1400, 1600], [1600, 1700], [5000, 5200]];

  it("歌でない行と空の行を除き、サビを整列後の時刻で判定する", () => {
    // TextAlive の 4800〜5400 は、×1・+200ms でローカルの 5000〜5600
    const scene = buildScene(lyrics, timings, [{ startMs: 4800, endMs: 5400 }], { offsetMs: 200, scale: 1 });
    expect(scene.phrases.map((p) => p.chars.join(""))).toEqual(["あいう", "え"]);
    expect(scene.phrases.map((p) => p.chorus)).toEqual([false, true]);
    expect(scene.phrases[0]).toMatchObject({ startMs: 1000, endMs: 1600, wordEnds: [2, 3] });
    expect(scene.chorus).toEqual([{ startMs: 5000, endMs: 5600 }]);
  });
});

describe("buildScene の英単語", () => {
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

describe("videoSize", () => {
  it("短辺を解像度にして、長辺は偶数にそろえる", () => {
    expect(videoSize("16:9", 1080)).toEqual({ width: 1920, height: 1080 });
    expect(videoSize("9:16", 720)).toEqual({ width: 720, height: 1280 });
    expect(videoSize("1:1", 720)).toEqual({ width: 720, height: 720 });
  });
});
