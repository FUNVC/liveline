import { describe, expect, it } from "vitest";
import { DEFAULT_OUTPUT_SETTINGS } from "@liveline/shared";
import { duplicateAddresses, fadedFixtures } from "./fixtures";

describe("duplicateAddresses", () => {
  it("同じ開始アドレスの器具だけを返す。未設定どうしは重複としない", () => {
    const fixtures = { ...DEFAULT_OUTPUT_SETTINGS.fixtures, a: { address: 1, delayMs: 0, fadeMs: 0 }, b: { address: 8, delayMs: 0, fadeMs: 0 }, c: { address: 1, delayMs: 0, fadeMs: 0 } };
    expect(duplicateAddresses(fixtures)).toEqual(new Set(["a", "c"]));
  });
});

describe("fadedFixtures", () => {
  const fixtures = { ...DEFAULT_OUTPUT_SETTINGS.fixtures, a: { address: 1, delayMs: 30, fadeMs: 200 } };

  it("フェード補正が入っていれば、設定をそのまま返す", () => {
    expect(fadedFixtures({ fixtures, fadeCorrection: true })).toBe(fixtures);
  });

  it("切っていれば、遅延とアドレスは残して、どの器具もフェードを 0 にする", () => {
    expect(fadedFixtures({ fixtures, fadeCorrection: false }).a).toEqual({ address: 1, delayMs: 30, fadeMs: 0 });
  });
});
