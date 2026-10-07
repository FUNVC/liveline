import { describe, expect, it } from "vitest";
import { videoFrame, videoPosition } from "./videoRange";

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

describe("videoFrame", () => {
  const video = (readyState: number, duration = 100) => ({ readyState, duration });

  it("範囲内でフレームがあれば frame", () => {
    const v = video(2);
    expect(videoFrame(v, 10, 0)).toEqual({ kind: "frame", video: v });
  });

  it("読み込み前と範囲外は outside", () => {
    expect(videoFrame(video(0), 10, 0)).toEqual({ kind: "outside" });
    expect(videoFrame(video(2), 1, -2)).toEqual({ kind: "outside" });
    expect(videoFrame(video(2), 100, 0)).toEqual({ kind: "outside" });
  });
});
