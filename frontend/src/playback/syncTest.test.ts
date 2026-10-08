import { describe, expect, it } from "vitest";
import { isFlashing, SYNC_BEATS } from "./syncTest";

describe("isFlashing", () => {
  it("音の鳴る位置から 0.1 秒だけ点滅する", () => {
    expect(isFlashing(0.5)).toBe(false);
    expect(isFlashing(1)).toBe(true);
    expect(isFlashing(1.09)).toBe(true);
    expect(isFlashing(1.1)).toBe(false);
  });

  it("最後の音のあとは点滅しない", () => {
    expect(isFlashing(SYNC_BEATS + 0.05)).toBe(true);
    expect(isFlashing(SYNC_BEATS + 1.05)).toBe(false);
  });
});
