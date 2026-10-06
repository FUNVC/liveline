import { describe, expect, it } from "vitest";
import { DEFAULT_OUTPUT_SETTINGS } from "@textalive/shared";
import { duplicateAddresses } from "./fixtures";

describe("duplicateAddresses", () => {
  it("同じ開始アドレスの器具だけを返す。未設定どうしは重複としない", () => {
    const fixtures = { ...DEFAULT_OUTPUT_SETTINGS.fixtures, a: { address: 1, delayMs: 0, fadeMs: 0 }, b: { address: 8, delayMs: 0, fadeMs: 0 }, c: { address: 1, delayMs: 0, fadeMs: 0 } };
    expect(duplicateAddresses(fixtures)).toEqual(new Set(["a", "c"]));
  });
});
