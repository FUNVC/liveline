import { describe, expect, it } from "vitest";
import { RATE_KEYS, RATES, seekTarget, transportAction } from "./shortcuts";

const press = (key: string, modifiers: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean }> = {}) =>
  transportAction({ key, metaKey: false, ctrlKey: false, altKey: false, ...modifiers });

describe("transportAction", () => {
  it("j・k・l・; が 5 秒戻し・2 秒戻し・2 秒進め・5 秒進めになる", () => {
    expect(["j", "k", "l", ";"].map((k) => press(k))).toEqual([
      { type: "seek", sec: -5 },
      { type: "seek", sec: -2 },
      { type: "seek", sec: 2 },
      { type: "seek", sec: 5 },
    ]);
  });

  it("1・2・3 が再生速度になる", () => {
    expect(RATE_KEYS).toHaveLength(RATES.length);
    expect(RATE_KEYS.map((k) => press(k))).toEqual(RATES.map((rate) => ({ type: "rate", rate })));
  });

  it("割り当てのないキーと、修飾キーつきは何もしない", () => {
    expect(press("a")).toBeNull();
    expect(press("1", { metaKey: true })).toBeNull();
    expect(press("j", { ctrlKey: true })).toBeNull();
  });
});

describe("seekTarget", () => {
  it("曲の範囲に収める", () => {
    expect(seekTarget(3, -5, 100)).toBe(0);
    expect(seekTarget(98, 5, 100)).toBe(100);
    expect(seekTarget(10, 2, 100)).toBe(12);
  });
});
