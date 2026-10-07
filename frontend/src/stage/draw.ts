// 操作画面のプレビューで使う、canvas への描画（1920×1080 の画面 1 枚ぶん）

import { LYRIC_BAND } from "../lighting/rig";

export const SCREEN_WIDTH = 1920;
export const SCREEN_HEIGHT = 1080;

// 映像の状態。none は指定なし・読み込めない、outside は動画の範囲外（開始オフセットで動画の頭より前・終わり以降）
export type VideoFrame = { kind: "none" } | { kind: "outside" } | { kind: "frame"; video: HTMLVideoElement };

function fillBlack(ctx: CanvasRenderingContext2D) {
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
}

function drawNoVideo(ctx: CanvasRenderingContext2D) {
  ctx.fillStyle = "#666";
  ctx.font = "bold 96px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("NO VIDEO", SCREEN_WIDTH / 2, SCREEN_HEIGHT / 2);
}

// 3840×540 の横長の映像の、左半分（lyricA）か右半分（lyricB）を、帯に置く
export function drawLyricScreen(ctx: CanvasRenderingContext2D, side: "lyricA" | "lyricB", frame: VideoFrame) {
  fillBlack(ctx);
  if (frame.kind === "none") return drawNoVideo(ctx);
  if (frame.kind === "outside") return;
  const { video } = frame;
  const half = video.videoWidth / 2;
  ctx.drawImage(video, side === "lyricA" ? 0 : half, 0, half, video.videoHeight, 0, LYRIC_BAND.y, SCREEN_WIDTH, LYRIC_BAND.height);
}

export function drawMotionScreen(ctx: CanvasRenderingContext2D, frame: VideoFrame) {
  fillBlack(ctx);
  if (frame.kind === "none") return drawNoVideo(ctx);
  if (frame.kind === "frame") ctx.drawImage(frame.video, 0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
}
