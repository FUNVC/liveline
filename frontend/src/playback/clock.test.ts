import { describe, expect, it } from "vitest";
import { correct, expectedPos } from "./clock";

describe("expectedPos", () => {
  it("アンカーからの経過時間を位置に足す", () => {
    expect(expectedPos({ posSec: 10, atEpochMs: 1000 }, 3500)).toBeCloseTo(12.5);
  });
});

describe("correct", () => {
  const frame = 1 / 30;

  it("1/4 フレーム未満のずれは速度を 1 に戻す", () => {
    expect(correct(0.005, frame)).toEqual({ kind: "rate", rate: 1 });
  });

  it("映像が進みすぎなら遅く、遅れているなら速くする", () => {
    const ahead = correct(0.03, frame);
    const behind = correct(-0.03, frame);
    expect(ahead.kind === "rate" && ahead.rate).toBeLessThan(1);
    expect(behind.kind === "rate" && behind.rate).toBeGreaterThan(1);
  });

  it("速度の変化は ±5% に収める", () => {
    const c = correct(0.09, frame);
    expect(c.kind === "rate" && c.rate).toBeCloseTo(0.95);
  });

  it("100ms 以上ずれたらシークで戻す", () => {
    expect(correct(0.2, frame)).toEqual({ kind: "seek" });
    expect(correct(-0.1, frame)).toEqual({ kind: "seek" });
  });
});
