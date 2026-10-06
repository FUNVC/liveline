import type { Effect } from "@textalive/shared";
import { describe, expect, it } from "vitest";
import { barPosition, beatEndSec, beatIndexAt, emptyLightingData, lightingBlocks, alignBarHead, clampToEmpty, movableBeats, moveBlock, paintRange, resizeBlock, shiftBeats } from "./editing";

const red: Effect = { pattern: "solid", direction: "right", palette: "single", speed: 1, color: [255, 0, 0], brightness: 1 };

describe("paintRange", () => {
  it("両端を含めて塗り、元の配列は変えない", () => {
    const steps = [null, null, null, null];
    expect(paintRange(steps, 1, 2, red)).toEqual([null, red, red, null]);
    expect(steps).toEqual([null, null, null, null]);
  });

  it("右から左へなぞっても同じ範囲になる", () => {
    expect(paintRange([null, null, null], 2, 0, red)).toEqual([red, red, red]);
  });

  it("null で塗ると消灯に戻る。範囲が配列の外へはみ出しても、配列の長さは変わらない", () => {
    expect(paintRange([red, red], -3, 9, null)).toEqual([null, null]);
  });
});

describe("barPosition", () => {
  it("小節の 1 拍目より前は小節に属さない", () => {
    expect(barPosition(1, 2, 4)).toBeNull();
  });

  it("1 拍目から数えて、4 拍ごとに小節が変わる", () => {
    expect(barPosition(2, 2, 4)).toEqual({ bar: 1, beat: 0 });
    expect(barPosition(5, 2, 4)).toEqual({ bar: 1, beat: 3 });
    expect(barPosition(6, 2, 4)).toEqual({ bar: 2, beat: 0 });
  });
});

describe("emptyLightingData", () => {
  it("拍と同じ長さのすべて消灯の演出データを作る", () => {
    expect(emptyLightingData("a".repeat(64), [0.5, 1], 120)).toMatchObject({ bpm: 120, beats: [0.5, 1], steps: [null, null], firstBarBeat: 0, beatsPerBar: 4 });
  });
});

describe("beatIndexAt", () => {
  const beats = [1, 2, 4];

  it("時刻を含む拍の番号を返す。拍の境界ちょうどは次の拍", () => {
    expect(beatIndexAt(beats, 1.5)).toBe(0);
    expect(beatIndexAt(beats, 2)).toBe(1);
    expect(beatIndexAt(beats, 3.9)).toBe(1);
  });

  it("最初の拍より前は 0、最後の拍より後は最後の拍", () => {
    expect(beatIndexAt(beats, 0)).toBe(0);
    expect(beatIndexAt(beats, 99)).toBe(2);
    expect(beatIndexAt([], 1)).toBe(0);
  });
});

describe("beatEndSec", () => {
  it("次の拍の時刻。最後の拍は直前の拍と同じ長さ", () => {
    expect(beatEndSec([1, 2, 4], 0)).toBe(2);
    expect(beatEndSec([1, 2, 4], 2)).toBe(6);
  });
});

describe("lightingBlocks", () => {
  const blue: Effect = { ...red, color: [0, 0, 255] };

  it("同じ動作が続く拍をまとめ、消灯の拍で区切る", () => {
    expect(lightingBlocks([red, red, null, red, blue, blue])).toEqual([
      { from: 0, to: 1, effect: red },
      { from: 3, to: 3, effect: red },
      { from: 4, to: 5, effect: blue },
    ]);
  });

  it("すべて消灯ならブロックはない", () => {
    expect(lightingBlocks([null, null])).toEqual([]);
  });
});

describe("shiftBeats", () => {
  const data = { ...emptyLightingData("a".repeat(64), [0.5, 1, 1.5, 2], 120), firstBarBeat: 2 };
  data.steps[1] = red;

  it("後ろへずらすと、すべての拍が同じだけ動き、動作は拍に付いたまま", () => {
    const shifted = shiftBeats(data, 0.25);
    expect(shifted.beats).toEqual([0.75, 1.25, 1.75, 2.25]);
    expect(shifted.steps).toEqual(data.steps);
    expect(shifted.firstBarBeat).toBe(2);
  });

  it("0 秒より前に出た拍は、動作ごと捨て、小節の 1 拍目は同じ拍に追従する", () => {
    const shifted = shiftBeats(data, -0.6);
    expect(shifted.beats).toEqual([0.4, 0.9, 1.4]);
    expect(shifted.steps).toEqual([red, null, null]);
    expect(shifted.firstBarBeat).toBe(1);
  });

  it("ちょうど 0 秒の拍は残す。小節の 1 拍目が捨てられたら、先頭の拍にする", () => {
    expect(shiftBeats(data, -0.5).beats).toEqual([0, 0.5, 1, 1.5]);
    expect(shiftBeats(data, -1.2).firstBarBeat).toBe(0);
  });

  it("浮動小数点の誤差を残さない", () => {
    expect(shiftBeats(data, 0.1).beats[0]).toBe(0.6);
  });
});

describe("alignBarHead", () => {
  const data = { ...emptyLightingData("sha", [0, 1, 2, 3, 4, 5, 6], null), beatsPerBar: 2, firstBarBeat: 0 };

  it("近い拍が小節の頭でなくても、その拍を小節の頭にして再生位置に合わせる", () => {
    // 黄色い線は 0, 2, 4, 6。2.9 に近いのは白い線の 3。0.1 秒戻るので先頭の拍は捨てられ、番号が 1 つ詰まる
    const result = alignBarHead(data, 2.9);
    expect(result.beats[2]).toBe(2.9);
    expect(result.beats[3]).toBe(3.9);
    expect(barPosition(2, result.firstBarBeat, 2)).toEqual({ bar: 2, beat: 0 });
  });

  it("同じ近さなら前の拍", () => {
    expect(alignBarHead(data, 2.5).beats[2]).toBe(2.5);
  });
});

describe("resizeBlock", () => {
  const A = red;
  const B: Effect = { ...red, color: [0, 0, 255] };
  const block = { from: 2, to: 3, effect: A };

  it("終わりを伸ばすと動作が広がり、縮めると消灯になる", () => {
    const steps = [null, null, A, A, null, null];
    expect(resizeBlock(steps, block, "end", 5)).toEqual([null, null, A, A, A, A]);
    expect(resizeBlock(steps, block, "end", 2)).toEqual([null, null, A, null, null, null]);
  });

  it("始まりを伸ばすと前へ広がる", () => {
    expect(resizeBlock([null, null, A, A, null], block, "start", 0)).toEqual([A, A, A, A, null]);
  });

  it("隣のブロックには食い込まず、反対側の端も越えない", () => {
    const steps = [B, null, A, A, null, B];
    expect(resizeBlock(steps, block, "start", 0)).toEqual([B, A, A, A, null, B]);
    expect(resizeBlock(steps, block, "end", 5)).toEqual([B, null, A, A, A, B]);
    expect(resizeBlock(steps, block, "start", 9)).toEqual([B, null, null, A, null, B]);
    expect(resizeBlock(steps, block, "end", 0)).toEqual([B, null, A, null, null, B]);
  });
});

describe("clampToEmpty", () => {
  const steps = [red, null, null, null, red, null];

  it("消灯の拍が続く範囲の中なら、そのまま", () => {
    expect(clampToEmpty(steps, 2, 1)).toBe(1);
    expect(clampToEmpty(steps, 2, 3)).toBe(3);
  });

  it("ブロックにぶつかる手前で止まる", () => {
    expect(clampToEmpty(steps, 2, 0)).toBe(1);
    expect(clampToEmpty(steps, 2, 5)).toBe(3);
  });
});

describe("moveBlock", () => {
  const block = { from: 2, to: 3, effect: red };
  const steps = [red, null, red, red, null, null, red];

  it("隣のブロックの手前までしか動かせない", () => {
    expect(movableBeats(steps, block, 5)).toBe(2);
    expect(movableBeats(steps, block, -5)).toBe(-1);
    expect(movableBeats(steps, block, 1)).toBe(1);
  });

  it("動かした分だけ、元の拍が消灯になり、新しい拍に動作が入る", () => {
    expect(moveBlock(steps, block, 1)).toEqual([red, null, null, red, red, null, red]);
  });
});
