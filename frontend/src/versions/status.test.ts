import type { LyricVersion, MotionVersion } from "@liveline/shared";
import { describe, expect, it } from "vitest";
import { lyricMismatches, motionDurationDiffers } from "./status";

const base = { id: "v", name: "v", createdAt: "", file: "", width: 1920, height: 1200, fps: 60 };
const lyric = { ...base, kind: "lyric", source: "export", durationMs: 1000, audioSha256: "a", sceneHash: "s", signature: "x" } satisfies LyricVersion;
const motion = (durationMs: number) => ({ ...base, kind: "motion", lit: false, durationMs }) satisfies MotionVersion;

describe("lyricMismatches", () => {
  it("音源と歌詞が書き出し時と同じなら食い違いなし", () => {
    expect(lyricMismatches(lyric, { audioSha256: "a", sceneHash: "s" })).toEqual([]);
  });

  it("音源・歌詞のどちらが変わったかを区別する", () => {
    expect(lyricMismatches(lyric, { audioSha256: "b", sceneHash: "s" })).toEqual(["書き出し後に音源が変わっています"]);
    expect(lyricMismatches(lyric, { audioSha256: "a", sceneHash: "t" })).toEqual(["書き出し後に歌詞・タイミングが変わっています"]);
    expect(lyricMismatches(lyric, { audioSha256: "b", sceneHash: "t" })).toHaveLength(2);
  });

  it("取り込んだ動画は歌詞から作ったものではないので、食い違いを調べない", () => {
    const imported = { ...base, kind: "lyric", source: "import", durationMs: 1000 } satisfies LyricVersion;
    expect(lyricMismatches(imported, { audioSha256: "b", sceneHash: null })).toEqual([]);
  });

  it("歌詞の確定値がなくなっていたら歌詞が変わったとみなす", () => {
    expect(lyricMismatches(lyric, { audioSha256: "a", sceneHash: null })).toHaveLength(1);
  });
});

describe("motionDurationDiffers", () => {
  it("許容範囲ちょうどまでは一致とみなし、超えたら差とみなす", () => {
    expect(motionDurationDiffers(motion(10_500), 10_000, 0)).toBe(false);
    expect(motionDurationDiffers(motion(9_500), 10_000, 0)).toBe(false);
    expect(motionDurationDiffers(motion(10_501), 10_000, 0)).toBe(true);
    expect(motionDurationDiffers(motion(9_499), 10_000, 0)).toBe(true);
  });

  it("動画の尺からオフセットを引いたものを曲の尺と比べる", () => {
    expect(motionDurationDiffers(motion(12_000), 10_000, 2_000)).toBe(false);
    expect(motionDurationDiffers(motion(10_000), 10_000, 2_000)).toBe(true);
    expect(motionDurationDiffers(motion(8_000), 10_000, -2_000)).toBe(false);
  });
});
