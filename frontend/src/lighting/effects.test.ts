import { describe, expect, it } from "vitest";
import type { Effect } from "@textalive/shared";
import { renderEffect } from "./effects";

const base: Effect = { name: "solid", speed: 1, color: [200, 100, 50], brightness: 1 };
const at = (effect: Partial<Effect>, t: number, i: number, n: number) => renderEffect({ ...base, ...effect }, t, i, n);

describe("renderEffect", () => {
  it("明るさ 0 で全演出が消灯する", () => {
    for (const name of ["solid", "flash", "chase", "wave", "rainbow"] as const) {
      expect(at({ name, brightness: 0 }, 0.3, 1, 4)).toEqual([0, 0, 0]);
    }
  });

  it("点滅は半周期ごとに点灯と消灯を繰り返す", () => {
    const flash: Partial<Effect> = { name: "flash", speed: 1 };
    expect(at(flash, 0.1, 0, 4)).toEqual(base.color);
    expect(at(flash, 0.6, 0, 4)).toEqual([0, 0, 0]);
    expect(at(flash, 1.1, 0, 4)).toEqual(base.color);
  });

  it("チェイスは先頭の器具が最も明るく、尾の先は消える", () => {
    const chase: Partial<Effect> = { name: "chase", color: [255, 0, 0], speed: 1 };
    // t=0 は a が先頭。後ろの器具ほど暗く、先頭の次（尾の反対側）は消えている
    expect(at(chase, 0, 0, 8)[0]).toBe(255);
    expect(at(chase, 0, 7, 8)[0]).toBeLessThan(255);
    expect(at(chase, 0, 1, 8)[0]).toBe(0);
  });

  it("チェイスは 1 周すると元の位置に戻る", () => {
    const chase: Partial<Effect> = { name: "chase", speed: 0.5 };
    expect(at(chase, 2, 3, 8)).toEqual(at(chase, 0, 3, 8));
  });

  it("レインボーは時刻が負でも色相が範囲内に収まる", () => {
    for (const rgb of [at({ name: "rainbow" }, -0.7, 2, 8), at({ name: "rainbow" }, 123.4, 5, 8)]) {
      for (const v of rgb) expect(v).toBeGreaterThanOrEqual(0);
      for (const v of rgb) expect(v).toBeLessThanOrEqual(255);
    }
  });
});
