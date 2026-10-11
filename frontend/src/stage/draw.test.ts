import { describe, expect, it, vi } from "vitest";
import { drawLyricScreen } from "./draw";

describe("drawLyricScreen", () => {
  it.each([
    ["lyricA", 0],
    ["lyricB", 1920],
  ] as const)("3840×540 の %s を中央の帯へ等倍で描く", (side, sourceX) => {
    const ctx = { fillRect: vi.fn(), drawImage: vi.fn(), globalAlpha: 1 } as unknown as CanvasRenderingContext2D;
    const video = { videoWidth: 3840, videoHeight: 540 } as HTMLVideoElement;

    drawLyricScreen(ctx, side, { kind: "frame", video });

    expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, 1920, 1080);
    expect(ctx.drawImage).toHaveBeenCalledExactlyOnceWith(video, sourceX, 0, 1920, 540, 0, 270, 1920, 540);
  });
});
