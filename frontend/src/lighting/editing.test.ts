import type { Effect, MovingEffect, Rgb } from "@liveline/shared";
import { describe, expect, it } from "vitest";
import { sameMovingEffect } from "./track";
import { barPosition, beatEndSec, beatIndexAt, cellIndexAt, cellSpanSec, emptyLightingData, splitBeats, lightingBlocks, alignBarHead, movableBeats, moveBlock, paintRange, placeBlock, resizeBlock, shiftBeats, upgradeLighting } from "./editing";

const red: Effect = { envelope: "hold", select: "all", direction: "right", palette: "single", speed: 1, color: [255, 0, 0], color2: [0, 0, 255], pulseOn: false, pulseSpeed: 4, colorRhythm: 0, brightness: 1 };
const moving: MovingEffect = { ...red, motion: "sweep", pan: 0, tilt: 30, range: 20 };

describe("paintRange", () => {
  it("両端を含めて塗り、元の配列は変えない", () => {
    const steps = [null, null, null, null];
    expect(paintRange(steps, 1, 2, red)).toEqual([null, red, red, null]);
    expect(steps).toEqual([null, null, null, null]);
  });

  it("終わりの拍から始めの拍を指定しても同じ範囲になる", () => {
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
  it("拍を 2 つに分けたマスの数だけ、すべて消灯の演出データを作る", () => {
    expect(emptyLightingData("a".repeat(64), [0.5, 1], 120)).toMatchObject({ bpm: 120, beats: [0.5, 1], firstBarBeat: 0, beatsPerBar: 4 });
    expect(Object.values(emptyLightingData("a".repeat(64), [0.5, 1], 120).lanes)).toEqual(Array(4).fill([null, null, null, null]));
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

describe("cellIndexAt・cellSpanSec", () => {
  const beats = [1, 2, 4];

  it("時刻を含むマスの番号を返す。拍の後ろ半分は次のマス", () => {
    expect(cellIndexAt(beats, 1.4)).toBe(0);
    expect(cellIndexAt(beats, 1.5)).toBe(1);
    expect(cellIndexAt(beats, 3)).toBe(3);
    expect(cellIndexAt(beats, 3.99)).toBe(3);
  });

  it("最初の拍より前は 0、最後の拍の長さを過ぎたら最後のマス。拍がなければ 0", () => {
    expect(cellIndexAt(beats, 0)).toBe(0);
    expect(cellIndexAt(beats, 99)).toBe(5);
    expect(cellIndexAt([], 1)).toBe(0);
  });

  it("マスの始まりと終わりの時刻は、拍を半分に割った位置になる", () => {
    expect(cellSpanSec(beats, 0)).toEqual([1, 1.5]);
    expect(cellSpanSec(beats, 1)).toEqual([1.5, 2]);
    expect(cellSpanSec(beats, 3)).toEqual([3, 4]);
    // 最後の拍は、直前の拍と同じ長さとみなす
    expect(cellSpanSec(beats, 5)).toEqual([5, 6]);
  });
});

describe("shiftBeats", () => {
  const data = { ...emptyLightingData("a".repeat(64), [0.5, 1, 1.5, 2], 120), firstBarBeat: 2 };
  // 拍 1 つぶん（2 マス）に動作を入れる
  data.lanes.parLight.splice(2, 2, red, red);
  data.lanes.movingLed.splice(4, 2, moving, moving);

  it("後ろへずらすと、すべての拍が同じだけ動き、動作は拍に付いたまま", () => {
    const shifted = shiftBeats(data, 0.25);
    expect(shifted.beats).toEqual([0.75, 1.25, 1.75, 2.25]);
    expect(shifted.lanes).toEqual(data.lanes);
    expect(shifted.firstBarBeat).toBe(2);
  });

  it("0 秒より前に出た拍は、動作ごと捨て、小節の 1 拍目は同じ拍に追従する", () => {
    const shifted = shiftBeats(data, -0.6);
    expect(shifted.beats).toEqual([0.4, 0.9, 1.4]);
    // どのレーンも同じだけ捨てる
    expect(shifted.lanes.parLight).toEqual(splitBeats([red, null, null]));
    expect(shifted.lanes.movingLed).toEqual(splitBeats([null, moving, null]));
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

describe("upgradeLighting", () => {
  const legacy = { pattern: "wave" as const, direction: "outward" as const, palette: "rainbow" as const, speed: 2, color: [1, 2, 3] as Rgb, brightness: 0.5 };
  const header = { audioSha256: "a".repeat(64), bpm: 120, beats: [0.5, 1, 1.5], beatsPerBar: 4, firstBarBeat: 0 };
  const v2 = { ...header, schemaVersion: 2 as const, steps: [null, legacy, null] };
  const upgraded = { envelope: "smooth", select: "flow", direction: "outward", palette: "rainbow", speed: 2, color: [1, 2, 3], color2: [1, 2, 3], pulseOn: false, pulseSpeed: 4, colorRhythm: 0, brightness: 0.5 };

  it("v2 の steps は LEDパーライトのレーンに入り、ほかのレーンは消灯になる", () => {
    const { lanes, ...rest } = upgradeLighting(v2);
    expect(rest).toEqual({ ...header, schemaVersion: 7 });
    expect(lanes.parLight).toEqual(splitBeats([null, upgraded, null]));
    expect(lanes.panelFx).toEqual(Array(6).fill(null));
    expect(lanes.starLed).toEqual(Array(6).fill(null));
    expect(lanes.movingLed).toEqual(Array(6).fill(null));
  });

  it("v3 の光り方は、明るさの変わり方とライトの選ばれ方に分かれる", () => {
    const moving = { ...legacy, pattern: "sparkle" as const, motion: "sweep" as const, pan: 0, tilt: 30, range: 20 };
    const { lanes } = upgradeLighting({ ...header, schemaVersion: 3, lanes: { parLight: [legacy, null, null], panelFx: [null, null, null], starLed: [null, null, null], movingLed: [null, moving, null] } });
    expect(lanes.parLight[0]).toEqual(upgraded);
    expect(lanes.movingLed[2]).toEqual({ ...upgraded, envelope: "hold", select: "random", motion: "sweep", pan: 0, tilt: 30, range: 20 });
  });

  it("v4 の拍ごとの演出は、拍を分けたマスの数だけ並べ直され、追加パルスは切った状態で足される", () => {
    const { pulseOn, pulseSpeed, colorRhythm, ...old } = red;
    const lane = [null, old, null];
    const { lanes, schemaVersion } = upgradeLighting({ ...header, schemaVersion: 4, lanes: { parLight: lane, panelFx: lane, starLed: lane, movingLed: [null, { ...old, motion: "sweep" as const, pan: 0, tilt: 30, range: 20 }, null] } });
    expect(schemaVersion).toBe(7);
    expect(lanes.parLight).toEqual([null, null, red, red, null, null]);
    expect(lanes.movingLed[2]).toMatchObject({ ...old, pulseOn: false, pulseSpeed: 4, colorRhythm: 0, motion: "sweep" });
  });

  it("v5 のマスごとの演出には、追加パルスを切った状態で足す", () => {
    const { pulseOn, pulseSpeed, colorRhythm, ...old } = red;
    const lane = [null, old, null, null, null, null];
    const { lanes } = upgradeLighting({ ...header, schemaVersion: 5, lanes: { parLight: lane, panelFx: lane, starLed: lane, movingLed: Array(6).fill(null) } });
    expect(lanes.parLight).toEqual([null, red, null, null, null, null]);
  });

  it("v6 のマスごとの演出には、色切り替えリズムを 0 で足し、追加パルスはそのまま残す", () => {
    const { colorRhythm, ...old } = { ...red, pulseOn: true, pulseSpeed: 2 };
    const lane = [null, old, null];
    const { lanes } = upgradeLighting({ ...header, schemaVersion: 6, lanes: { parLight: lane, panelFx: lane, starLed: lane, movingLed: [null, null, null] } });
    expect(lanes.parLight[1]).toEqual({ ...red, pulseOn: true, pulseSpeed: 2, colorRhythm: 0 });
  });

  it("いまの形はそのまま返す", () => {
    const current = emptyLightingData("a".repeat(64), [0, 1], null);
    expect(upgradeLighting(current)).toBe(current);
  });
});

describe("ムービングLEDのレーンの編集", () => {
  const other: MovingEffect = { ...moving, pan: 10 };

  it("色や光り方が同じでも、向きの設定が違えば別のブロックになる", () => {
    expect(sameMovingEffect(moving, { ...moving })).toBe(true);
    expect(sameMovingEffect(moving, other)).toBe(false);
    const blocks = lightingBlocks([moving, moving, other, other, null], sameMovingEffect);
    expect(blocks).toEqual([
      { from: 0, to: 1, effect: moving },
      { from: 2, to: 3, effect: other },
    ]);
  });

  it("動かす・伸ばす処理は、ムービングの動作を保ったまま使える", () => {
    const steps: (MovingEffect | null)[] = [moving, moving, null, null, other];
    const block = lightingBlocks(steps, sameMovingEffect)[0];
    expect(moveBlock(steps, block, movableBeats(steps, block, 5))).toEqual([null, null, moving, moving, other]);
    expect(resizeBlock(steps, block, "end", 9)).toEqual([moving, moving, moving, moving, other]);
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

describe("placeBlock", () => {
  const steps = [null, null, null, null, red, null];

  it("指定した長さのブロックを置く", () => {
    expect(placeBlock(steps, 0, 2, moving)).toEqual([moving, moving, null, null, red, null]);
  });

  it("右のブロックにぶつかる手前までに縮める", () => {
    expect(placeBlock(steps, 1, 4, moving)).toEqual([null, moving, moving, moving, red, null]);
  });

  it("配列の端を越えない", () => {
    expect(placeBlock(steps, 5, 4, moving)).toEqual([null, null, null, null, red, moving]);
  });

  it("置く拍がすでに埋まっていれば置けない", () => {
    expect(placeBlock(steps, 4, 2, moving)).toBeNull();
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
