import { describe, expect, it } from "vitest";
import { videoSize } from "./presets";

describe("videoSize", () => {
  it("16:10 の 1200p は、プロジェクターの 1920×1200 になる", () => {
    expect(videoSize("16:10", 1200)).toEqual({ width: 1920, height: 1200 });
  });

  it("縦長は短辺が幅、長辺は偶数にそろう", () => {
    expect(videoSize("9:16", 1080)).toEqual({ width: 1080, height: 1920 });
    expect(videoSize("64:9", 540)).toEqual({ width: 3840, height: 540 });
    expect(videoSize("16:9", 720)).toEqual({ width: 1280, height: 720 });
  });
});
