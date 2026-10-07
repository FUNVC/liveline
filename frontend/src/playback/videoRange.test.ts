import { describe, expect, it } from "vitest";
import { videoPosition } from "./videoRange";

describe("videoPosition", () => {
  it("曲の位置にオフセットを足した位置を返す", () => {
    expect(videoPosition(10, 2, 100)).toBe(12);
    expect(videoPosition(10, -2, 100)).toBe(8);
  });

  it("動画の頭より前は範囲外。ちょうど 0 は範囲内", () => {
    expect(videoPosition(1, -2, 100)).toBeNull();
    expect(videoPosition(2, -2, 100)).toBe(0);
  });

  it("動画の終わり以降は範囲外", () => {
    expect(videoPosition(99, 0, 100)).toBe(99);
    expect(videoPosition(98, 2, 100)).toBeNull();
    expect(videoPosition(100, 0, 100)).toBeNull();
  });

  it("動画の尺が分からない間は、終わりを判断しない", () => {
    expect(videoPosition(1000, 0, NaN)).toBe(1000);
    expect(videoPosition(1, -2, NaN)).toBeNull();
  });
});
