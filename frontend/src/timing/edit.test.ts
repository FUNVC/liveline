import { describe, expect, it } from "vitest";
import { moveRange, neighborBounds, replaceRange, resizeRange, snap, units } from "./edit";
import { toLrc, toSrt, toTextAliveJson, lrcTime, srtTime } from "./exportFormats";
import { emptyHistory, record, redo, undo } from "./history";
import { normalize, spans, type Lyrics, type Timing } from "../shared/model";
import { computePeaks } from "./peaks";

// 「あい」「う」の 2 単語（1 フレーズ）+ 「え」の 1 フレーズ。文字: あ い う え
const lyrics: Lyrics = {
  phrases: [
    { sung: true, words: [{ chars: ["あ", "い"] }, { chars: ["う"] }] },
    { sung: true, words: [{ chars: ["え"] }] },
  ],
};
const timings: Timing[] = [
  [1000, 1200],
  [1200, 1600],
  [1700, 2000],
  [2500, 3000],
];

describe("units", () => {
  it("フレーズ・単語を文字番号の範囲にする", () => {
    const u = units(lyrics);
    expect(u[0].range).toEqual({ from: 0, to: 3 });
    expect(u[0].words).toEqual([{ from: 0, to: 2 }, { from: 2, to: 3 }]);
    expect(u[1].range).toEqual({ from: 3, to: 4 });
  });
});

describe("moveRange", () => {
  it("単語を動かすと中の文字が同じだけ動き、親の範囲は子から決まる", () => {
    const moved = moveRange(timings, { from: 0, to: 2 }, -500);
    expect(moved.slice(0, 2)).toEqual([[500, 700], [700, 1100]]);
    expect(spans(lyrics, moved)[0].startMs).toBe(500);
  });
  it("隣の文字に重なる手前で止まる", () => {
    // 「あい」は次の「う」の開始 1700 を越えられない
    expect(moveRange(timings, { from: 0, to: 2 }, 400).slice(0, 2)).toEqual([[1100, 1300], [1300, 1700]]);
    // 先頭の文字は 0 より前へ行けない
    expect(moveRange(timings, { from: 0, to: 1 }, -5000)[0]).toEqual([0, 200]);
  });
  it("動かせる幅がないときは変えない", () => {
    const tight: Timing[] = [[0, 100], [100, 200], [200, 300]];
    expect(moveRange(tight, { from: 1, to: 2 }, 50)).toEqual(tight);
  });
});

describe("resizeRange", () => {
  it("終了を伸ばすと中の文字が比率を保って伸びる", () => {
    const r = resizeRange(timings, { from: 0, to: 2 }, "end", 1700);
    // 1000〜1600 を 1000〜1700 へ（×7/6）
    expect(r.slice(0, 2)).toEqual([[1000, 1233], [1233, 1700]]);
  });
  it("反対側の端と隣の文字は越えられない", () => {
    expect(resizeRange(timings, { from: 0, to: 2 }, "end", 9999)[1][1]).toBe(1700);
    expect(resizeRange(timings, { from: 0, to: 2 }, "end", 0)[1][1]).toBe(1000);
    expect(resizeRange(timings, { from: 2, to: 3 }, "start", 0)[2][0]).toBe(1600);
  });
  it("長さ 0 の範囲は全文字を新しい開始に置く", () => {
    const zero: Timing[] = [[500, 500], [500, 500]];
    expect(resizeRange(zero, { from: 0, to: 2 }, "start", 0)).toEqual([[0, 0], [0, 0]]);
  });
});

describe("snap", () => {
  it("閾値内で最も近い点に吸着する", () => {
    expect(snap(1195, [1200, 1000], 10)).toBe(1200);
    expect(snap(1150, [1200], 10)).toBe(1150);
  });
  it("隣の境界を候補にできる", () => {
    expect(neighborBounds(timings, { from: 1, to: 2 })).toEqual([1200, 1700]);
    expect(neighborBounds(timings, { from: 3, to: 4 })).toEqual([2000]);
  });
});

describe("history", () => {
  it("Undo / Redo で戻って進み、新しい変更で Redo は消える", () => {
    let h = record(emptyHistory<number>(), 1);
    h = record(h, 2);
    const u = undo(h, 3)!;
    expect(u.value).toBe(2);
    const r = redo(u.history, 2)!;
    expect(r.value).toBe(3);
    expect(record(u.history, 2).future).toEqual([]);
    expect(undo(emptyHistory<number>(), 0)).toBeNull();
  });
});

describe("書き出し", () => {
  it("LRC は 10ms、SRT は 1ms 単位で桁上がりする", () => {
    expect(lrcTime(59999)).toBe("01:00.00");
    expect(lrcTime(61234)).toBe("01:01.23");
    expect(srtTime(3723004)).toBe("01:02:03,004");
  });
  it("歌でない行は LRC・SRT に出さない", () => {
    const l: Lyrics = { phrases: [{ ...lyrics.phrases[0], sung: false }, lyrics.phrases[1]] };
    expect(toLrc(l, timings)).toBe("[00:02.50]え\n");
    expect(toSrt(l, timings)).toBe("1\n00:00:02,500 --> 00:00:03,000\nえ\n\n");
  });
  it("TextAlive 互換 JSON は取り込み直すと同じ歌詞・タイミングになる", () => {
    const json = toTextAliveJson(lyrics, timings, { phrases: [] });
    const back = normalize(JSON.parse(json));
    expect(back.lyrics.phrases.map((p) => p.words.map((w) => w.chars))).toEqual(
      lyrics.phrases.map((p) => p.words.map((w) => w.chars)),
    );
    expect(back.original).toEqual(timings);
  });
});

describe("computePeaks", () => {
  it("bucket ごとの全チャンネルの最大絶対値を返す", () => {
    // 1000Hz・10ms なので 10 サンプルで 1 bucket
    const a = new Float32Array(25);
    const b = new Float32Array(25);
    a[3] = -0.5;
    b[12] = 0.75;
    const p = computePeaks([a, b], 1000, 10);
    expect(Array.from(p)).toEqual([0.5, 0.75, 0]);
  });
});

describe("replaceRange", () => {
  it("範囲の外の値は base のまま、中だけ from の値になる", () => {
    const base: Timing[] = [[0, 1], [1, 2], [2, 3], [3, 4]];
    const from: Timing[] = [[10, 11], [11, 12], [12, 13], [13, 14]];
    expect(replaceRange(base, from, { from: 1, to: 3 })).toEqual([[0, 1], [11, 12], [12, 13], [3, 4]]);
  });
});
