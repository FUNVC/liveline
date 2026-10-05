import { describe, expect, it } from "vitest";
import { DEFAULT_FIXTURES, duplicateAddresses, parseFixtures } from "./fixtures";

describe("parseFixtures", () => {
  it("範囲外のアドレスと不正な遅延は既定に戻す", () => {
    const parsed = parseFixtures({
      a: { address: 0, delayMs: -5 },
      b: { address: 510, delayMs: "x" },
      c: { address: 1.5, delayMs: null },
      d: { address: 509, delayMs: 12.5 },
    });
    expect(parsed.a).toEqual(DEFAULT_FIXTURES.a);
    expect(parsed.b).toEqual(DEFAULT_FIXTURES.b);
    expect(parsed.c).toEqual(DEFAULT_FIXTURES.c);
    expect(parsed.d).toEqual({ address: 509, delayMs: 12.5 });
  });
});

describe("duplicateAddresses", () => {
  it("同じ開始アドレスの器具だけを返す。未設定どうしは重複としない", () => {
    const fixtures = { ...DEFAULT_FIXTURES, a: { address: 1, delayMs: 0 }, b: { address: 8, delayMs: 0 }, c: { address: 1, delayMs: 0 } };
    expect(duplicateAddresses(fixtures)).toEqual(new Set(["a", "c"]));
  });
});
