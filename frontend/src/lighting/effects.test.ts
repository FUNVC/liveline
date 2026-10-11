import { describe, expect, it } from "vitest";
import { DIRECTIONS, ENVELOPES, SELECTS, type Effect } from "@liveline/shared";
import { renderEffect, shortestStep, slotOf } from "./effects";

const base: Effect = { envelope: "hold", select: "all", direction: "right", palette: "single", speed: 1, color: [200, 100, 50], color2: [10, 20, 250], pulseOn: false, pulseSpeed: 4, colorRhythm: 0, brightness: 1 };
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
  it("追加パルスは、ほかで決まった明るさに、別の速さのパルスを掛ける", () => {
    const pulse = (t: number, effect: Partial<Effect> = {}) => at({ pulseOn: true, pulseSpeed: 4, colorRhythm: 0, color: [255, 255, 255], speed: 1, ...effect }, t, 0)[0];
    // パルスの頭で最も明るく、次のパルスまでに暗くなる
    expect(pulse(0)).toBe(255);
    expect(pulse(0.1)).toBeLessThan(pulse(0.01));
    expect(pulse(0.24)).toBeLessThan(10);
    expect(pulse(0.25)).toBe(255);
    // 点滅の消灯中は、パルスがあっても消灯のまま
    expect(pulse(0.6, { envelope: "flash" })).toBe(0);
    // 切ると、パルスはかからない
    expect(at({ pulseOn: false, pulseSpeed: 4, colorRhythm: 0, color: [255, 255, 255] }, 0.1, 0)[0]).toBe(255);
  });

  it("明るさ 0 では、どの組み合わせも消灯する", () => {
    for (const envelope of ENVELOPES) for (const select of SELECTS) expect(at({ envelope, select, brightness: 0 }, 0.3, 1)).toEqual([0, 0, 0]);
  });

  it("点灯のままは、変わらず点灯する", () => {
    for (const t of [0, 0.3, 0.9, 5.5]) expect(at({}, t, 0)).toEqual(base.color);
  });

  it("ついたり消えたりは半周期ごとに点灯と消灯を繰り返す", () => {
    expect(at({ envelope: "flash" }, 0.1, 0)).toEqual(base.color);
    expect(at({ envelope: "flash" }, 0.6, 0)).toEqual([0, 0, 0]);
    expect(at({ envelope: "flash" }, 1.1, 0)).toEqual(base.color);
  });

  it("ゆっくりついて消えるは、暗いところから明るくなり、周期の半ばで最も明るくなる", () => {
    const smooth = (t: number) => at({ envelope: "smooth", color: [255, 255, 255] }, t, 0)[0];
    expect(smooth(0)).toBe(0);
    expect(smooth(0.25)).toBeLessThan(smooth(0.5));
    expect(smooth(0.5)).toBe(255);
    expect(smooth(0.75)).toBeLessThan(smooth(0.5));
    expect(smooth(1)).toBe(0);
  });

  it("パルスは周期の頭で最も明るく、周期の終わりに向けて消えていく", () => {
    const pulse = (t: number) => at({ envelope: "pulse", color: [255, 255, 255] }, t, 0)[0];
    expect(pulse(0)).toBe(255);
    expect(pulse(0.5)).toBeLessThan(pulse(0.25));
    expect(pulse(0.99)).toBe(0);
    expect(pulse(1)).toBe(255);
  });

  it("順番に 1 つずつは、向きに沿って 1 台ずつ移る", () => {
    expect(lit({ select: "chase" }, 0)).toEqual([0]);
    expect(lit({ select: "chase" }, 1 / 8)).toEqual([1]);
    expect(lit({ select: "chase", direction: "left" }, 0)).toEqual([7]);
    // 両側へは左右の 2 台ずつ動く
    expect(lit({ select: "chase", direction: "outward" }, 0)).toEqual([3, 4]);
    expect(lit({ select: "chase", direction: "outward" }, 0.25)).toEqual([2, 5]);
    expect(lit({ select: "chase", direction: "inward" }, 0)).toEqual([0, 7]);
  });

  it("順に増えて全部は、点いた器具を残したまま増え、周期の頭で消えて最初から", () => {
    expect(lit({ select: "fill", direction: "inward" }, 0)).toEqual([0, 7]);
    expect(lit({ select: "fill", direction: "inward" }, 0.5)).toEqual([0, 1, 2, 5, 6, 7]);
    expect(lit({ select: "fill", direction: "inward" }, 0.99)).toHaveLength(8);
    expect(lit({ select: "fill", direction: "inward" }, 1)).toEqual([0, 7]);
  });

  it("交互は、隣どうしが逆になり、半周期ごとに入れ替わる", () => {
    expect(lit({ select: "alternate" }, 0)).toEqual([0, 2, 4, 6]);
    expect(lit({ select: "alternate" }, 0.5)).toEqual([1, 3, 5, 7]);
  });

  it("ランダムは、同じ時刻なら同じ器具が点き、周期が変わると点く器具が変わる", () => {
    const random = { select: "random" as const };
    expect(lit(random, 0.2)).toEqual(lit(random, 0.7));
    const steps = [0, 1, 2, 3, 4, 5].map((t) => lit(random, t).join());
    expect(new Set(steps).size).toBeGreaterThan(1);
  });

  it("ずらして流れるは、全部の器具が動き、向きに沿って 1 台ぶんずつ遅れる", () => {
    const flow = { select: "flow" as const, envelope: "pulse" as const };
    expect(at(flow, 0, 0)).toEqual(base.color);
    expect(at(flow, 0, 1)[0]).toBeLessThan(base.color[0]);
    // 1 台ぶん（周期の 1/8）進むと、次の器具がパルスの頭になる
    expect(at(flow, 1 / 8, 1)).toEqual(base.color);
    expect(at(flow, 1 / 8, 0)[0]).toBeGreaterThan(0);
    expect(at(flow, 1 / 8, 0)[0]).toBeLessThan(base.color[0]);
  });

  it("交互に 2 色は 1 台おきに色が変わり、左右に 2 色は左半分と右半分で色が変わる", () => {
    const alternate = { palette: "alternate" as const };
    expect([0, 1, 2, 3].map((i) => at(alternate, 0, i))).toEqual([base.color, base.color2, base.color, base.color2]);
    const split = { palette: "split" as const };
    expect([0, 3, 4, 7].map((i) => at(split, 0, i))).toEqual([base.color, base.color, base.color2, base.color2]);

    // 色切り替えリズム 2 は、半周期ごとに 2 色の割り当てが入れ替わる。0 のときは入れ替わらない
    expect([0, 1].map((i) => at({ ...alternate, colorRhythm: 2 }, 0.25, i))).toEqual([base.color, base.color2]);
    expect([0, 1].map((i) => at({ ...alternate, colorRhythm: 2 }, 0.75, i))).toEqual([base.color2, base.color]);
    expect([0, 7].map((i) => at({ ...split, colorRhythm: 2 }, 0.75, i))).toEqual([base.color2, base.color]);
    expect([0, 1].map((i) => at(alternate, 0.75, i))).toEqual([base.color, base.color2]);
  });

  it("カラフルは器具ごとに色が違い、時間とともに全体が流れ、時刻が負でも色の値が範囲内に収まる", () => {
    const rainbow = { palette: "rainbow" as const };
    expect(at(rainbow, 0, 0)).not.toEqual(at(rainbow, 0, 4));
    expect(at(rainbow, 0, 0)).not.toEqual(at(rainbow, 1, 0));
    // 流れる速さは、光り方の速さと関係ない
    expect(at({ ...rainbow, speed: 5 }, 1, 0)).toEqual(at({ ...rainbow, speed: 1 }, 1, 0));
    for (const rgb of [at(rainbow, -0.7, 2), at(rainbow, 123.4, 5)]) {
      for (const v of rgb) expect(v >= 0 && v <= 255).toBe(true);
    }
  });
});

// 明るさの変わり方とライトの選ばれ方に分ける前の光り方の式。保存済みの演出が、同じ見た目で変換されることを確かめる
describe("以前の光り方との一致", () => {
  const frac = (x: number) => x - Math.floor(x);
  const random = (step: number, i: number) => frac(Math.sin(step * 12.9898 + i * 78.233) * 43758.5453);
  const legacy: Record<string, [Partial<Effect>, (phase: number, k: number, m: number, i: number) => number]> = {
    solid: [{ envelope: "hold", select: "all" }, () => 1],
    flash: [{ envelope: "flash", select: "all" }, (phase) => (frac(phase) < 0.5 ? 1 : 0)],
    pulse: [{ envelope: "pulse", select: "all" }, (phase) => (1 - frac(phase)) ** 2],
    alternate: [{ envelope: "hold", select: "alternate" }, (phase, _k, _m, i) => ((i + Math.floor(phase * 2)) % 2 === 0 ? 1 : 0)],
    sparkle: [{ envelope: "hold", select: "random" }, (phase, _k, _m, i) => (random(Math.floor(phase), i) < 0.4 ? 1 : 0)],
    chase: [{ envelope: "hold", select: "chase" }, (phase, k, m) => (k === Math.floor(frac(phase) * m) ? 1 : 0)],
    fill: [{ envelope: "hold", select: "fill" }, (phase, k, m) => (k <= Math.floor(frac(phase) * m) ? 1 : 0)],
  };

  for (const [name, [effect, level]] of Object.entries(legacy)) {
    it(`${name} と同じ明るさになる`, () => {
      for (const direction of DIRECTIONS) {
        for (const speed of [0.5, 1, 4]) {
          for (const t of [0, 0.13, 0.5, 0.99, 1, 2.37, 7.9]) {
            for (let i = 0; i < 8; i++) {
              const { k, m } = slotOf(direction, i, 8);
              const expected = Math.round(255 * level(t * speed, k, m, i));
              expect(at({ ...effect, direction, speed, color: [255, 255, 255] }, t, i)[0]).toBe(expected);
            }
          }
        }
      }
    });
  }

  it("ウェーブは、ずらして流れる × ゆっくりの山が半周期ずれたものと同じ", () => {
    const wave = (phase: number, k: number, m: number) => (Math.cos(2 * Math.PI * (phase - k / m)) + 1) / 2;
    for (const t of [0, 0.13, 0.5, 1.7]) {
      for (let i = 0; i < 8; i++) {
        const { k, m } = slotOf("right", i, 8);
        const expected = Math.round(255 * wave(t + 0.5, k, m));
        expect(Math.abs(at({ envelope: "smooth", select: "flow", color: [255, 255, 255] }, t, i)[0] - expected)).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("shortestStep", () => {
  it("順番に 1 つずつは 1 周期を器具の順番の数で割った間隔で切り替わる。両側へは順番が半分なので間隔が倍になる", () => {
    expect(shortestStep({ ...base, select: "chase", speed: 1 }, 8)).toBe(1 / 8);
    expect(shortestStep({ ...base, select: "chase", direction: "outward", speed: 1 }, 8)).toBe(1 / 4);
  });

  it("明るさの変わり方の切り替わりは、ステップの長さに対する割合で数える", () => {
    expect(shortestStep({ ...base, envelope: "flash", select: "chase" }, 8)).toBe(1 / 16);
    expect(shortestStep({ ...base, envelope: "pulse", select: "alternate" }, 8)).toBe(1 / 2);
  });

  it("追加パルスの周期も切り替わりに数え、短いほうを返す", () => {
    expect(shortestStep({ ...base, pulseOn: true, pulseSpeed: 4 }, 8)).toBe(1 / 4);
    expect(shortestStep({ ...base, select: "chase", pulseOn: true, pulseSpeed: 1 }, 8)).toBe(1 / 8);
    expect(shortestStep({ ...base, pulseOn: false, pulseSpeed: 4 }, 8)).toBeNull();
  });

  it("切り替わりのない点灯のままと、速さ 0 は null", () => {
    expect(shortestStep(base, 8)).toBeNull();
    expect(shortestStep({ ...base, select: "flow" }, 8)).toBeNull();
    expect(shortestStep({ ...base, envelope: "flash", speed: 0 }, 8)).toBeNull();
  });
});
