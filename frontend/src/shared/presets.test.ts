import { describe, expect, it } from "vitest";
import { videoSize } from "./presets";

describe("videoSize", () => {
  it("短辺が解像度で、64:9 はライブ 2 画面ぶんの 3840×540 になる", () => {
    expect(videoSize("64:9", 540)).toEqual({ width: 3840, height: 540 });
    expect(videoSize("16:9", 720)).toEqual({ width: 1280, height: 720 });
    expect(videoSize("16:9", 1080)).toEqual({ width: 1920, height: 1080 });
  });
});
