import { describe, expect, it } from "vitest";
import { PATTERNS, type Effect } from "@textalive/shared";
import { renderEffect, shortestStep, slotOf } from "./effects";

const base: Effect = { pattern: "solid", direction: "right", palette: "single", speed: 1, color: [200, 100, 50], brightness: 1 };
const at = (effect: Partial<Effect>, t: number, i: number, n = 8) => renderEffect({ ...base, ...effect }, t, i, n);
// 8 台のうち点いている器具の番号
const lit = (effect: Partial<Effect>, t: number) => [...Array(8).keys()].filter((i) => at(effect, t, i)[0] > 0);

describe("slotOf", () => {
  it("中央から両側へは、中央の 2 台が先頭で、左右の同じ距離の器具が同じ順番になる", () => {
    expect([...Array(8).keys()].map((i) => slotOf("outward", i, 8).k)).toEqual([3, 2, 1, 0, 0, 1, 2, 3]);
    expect([...Array(8).keys()].map((i) => slotOf("inward", i, 8).k)).toEqual([0, 1, 2, 3, 3, 2, 1, 0]);
    expect(slotOf("outward", 0, 8).m).toBe(4);
  });

  it("奇数台では、中央の 1 台が先頭になる", () => {
    expect([...Array(5).keys()].map((i) => slotOf("outward", i, 5).k)).toEqual([2, 1, 0, 1, 2]);
  });
});

describe("renderEffect", () => {
  it("明るさ 0 では、どの光り方も消灯する", () => {
    for (const pattern of PATTERNS) expect(at({ pattern, brightness: 0 }, 0.3, 1)).toEqual([0, 0, 0]);
  });

  it("点滅は半周期ごとに点灯と消灯を繰り返す", () => {
    expect(at({ pattern: "flash" }, 0.1, 0)).toEqual(base.color);
    expect(at({ pattern: "flash" }, 0.6, 0)).toEqual([0, 0, 0]);
    expect(at({ pattern: "flash" }, 1.1, 0)).toEqual(base.color);
  });

  it("パルスは周期の頭で最も明るく、周期の終わりに向けて消えていく", () => {
    const pulse = (t: number) => at({ pattern: "pulse", color: [255, 255, 255] }, t, 0)[0];
    expect(pulse(0)).toBe(255);
    expect(pulse(0.5)).toBeLessThan(pulse(0.25));
    expect(pulse(0.99)).toBe(0);
    expect(pulse(1)).toBe(255);
  });

  it("チェイスは向きに沿って 1 台ずつ移る", () => {
    expect(lit({ pattern: "chase" }, 0)).toEqual([0]);
    expect(lit({ pattern: "chase" }, 1 / 8)).toEqual([1]);
    expect(lit({ pattern: "chase", direction: "left" }, 0)).toEqual([7]);
    // 両側へは左右の 2 台ずつ動く
    expect(lit({ pattern: "chase", direction: "outward" }, 0)).toEqual([3, 4]);
    expect(lit({ pattern: "chase", direction: "outward" }, 0.25)).toEqual([2, 5]);
    expect(lit({ pattern: "chase", direction: "inward" }, 0)).toEqual([0, 7]);
  });

  it("順に点灯は、点いた器具を残したまま増え、周期の頭で消えて最初から", () => {
    expect(lit({ pattern: "fill", direction: "inward" }, 0)).toEqual([0, 7]);
    expect(lit({ pattern: "fill", direction: "inward" }, 0.5)).toEqual([0, 1, 2, 5, 6, 7]);
    expect(lit({ pattern: "fill", direction: "inward" }, 0.99)).toHaveLength(8);
    expect(lit({ pattern: "fill", direction: "inward" }, 1)).toEqual([0, 7]);
  });

  it("交互は、隣どうしが逆になり、半周期ごとに入れ替わる", () => {
    expect(lit({ pattern: "alternate" }, 0)).toEqual([0, 2, 4, 6]);
    expect(lit({ pattern: "alternate" }, 0.5)).toEqual([1, 3, 5, 7]);
  });

  it("ランダムは、同じ時刻なら同じ器具が点き、周期が変わると点く器具が変わる", () => {
    const sparkle = { pattern: "sparkle" as const };
    expect(lit(sparkle, 0.2)).toEqual(lit(sparkle, 0.7));
    const steps = [0, 1, 2, 3, 4, 5].map((t) => lit(sparkle, t).join());
    expect(new Set(steps).size).toBeGreaterThan(1);
  });

  it("カラフルは器具ごとに色が違い、時刻が負でも色の値が範囲内に収まる", () => {
    const rainbow = { palette: "rainbow" as const };
    expect(at(rainbow, 0, 0)).not.toEqual(at(rainbow, 0, 4));
    for (const rgb of [at(rainbow, -0.7, 2), at(rainbow, 123.4, 5)]) {
      for (const v of rgb) expect(v >= 0 && v <= 255).toBe(true);
    }
  });
});

describe("shortestStep", () => {
  it("チェイスは 1 周期を器具の順番の数で割った間隔で切り替わる。両側へは順番が半分なので間隔が倍になる", () => {
    expect(shortestStep({ ...base, pattern: "chase", speed: 1 }, 8)).toBe(1 / 8);
    expect(shortestStep({ ...base, pattern: "chase", direction: "outward", speed: 1 }, 8)).toBe(1 / 4);
  });

  it("切り替わりのない点灯と、速さ 0 は null", () => {
    expect(shortestStep(base, 8)).toBeNull();
    expect(shortestStep({ ...base, pattern: "flash", speed: 0 }, 8)).toBeNull();
  });
});
