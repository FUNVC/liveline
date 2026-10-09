import { describe, expect, it } from "vitest";
import { DEFAULT_VIDEO, upgradeVideo, videoSize, type VideoSettings } from "./presets";

describe("videoSize", () => {
  it("短辺が解像度で、64:9 はライブ 2 画面ぶんの 3840×540 になる", () => {
    expect(videoSize("64:9", 540)).toEqual({ width: 3840, height: 540 });
    expect(videoSize("16:9", 720)).toEqual({ width: 1280, height: 720 });
    expect(videoSize("16:9", 1080)).toEqual({ width: 1920, height: 1080 });
  });
});

describe("upgradeVideo", () => {
  it("いまは選べない比率と解像度は既定の値にし、ほかの設定は残す", () => {
    const old = { preset: "pop", aspect: "16:10", resolution: 1200, fps: 60 } as unknown as VideoSettings;
    expect(upgradeVideo(old)).toEqual({ preset: "pop", aspect: DEFAULT_VIDEO.aspect, resolution: DEFAULT_VIDEO.resolution, fps: 60 });
  });

  it("選べる値はそのまま", () => {
    const settings: VideoSettings = { preset: "karaoke", aspect: "16:9", resolution: 1080, fps: 30 };
    expect(upgradeVideo(settings)).toEqual(settings);
  });
});
