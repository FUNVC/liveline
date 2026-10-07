// 操作画面のプレビューで使う、canvas への描画（1920×1080 の画面 1 枚ぶん）

import type { Rgb } from "@liveline/shared";
import { beamDirection, type MovingState } from "../lighting/moving";
import { LYRIC_BAND, RIG, type LyricScreen } from "../lighting/rig";
import type { StageState } from "../lighting/stage";

export const SCREEN_WIDTH = 1920;
export const SCREEN_HEIGHT = 1080;

// リリックビデオの既定の明るさ。パネルFX・スターLEDは常に 100%
export const DEFAULT_LYRIC_BRIGHTNESS = 0.7;

// 映像の状態。none は指定なし・読み込めない、outside は動画の範囲外（開始オフセットで動画の頭より前・終わり以降）
export type VideoFrame = { kind: "none" } | { kind: "outside" } | { kind: "frame"; video: HTMLVideoElement };

// 照明を重ねて描くときの指定
export type LyricLights = { stage: Pick<StageState, "panelFx" | "starLed">; brightness: number };

const rgba = ([r, g, b]: Rgb, alpha = 1) => `rgba(${r}, ${g}, ${b}, ${alpha})`;
const isOff = ([r, g, b]: Rgb) => r + g + b === 0;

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

const PANEL_GLOW_PX = 40;
const STAR_GLOW_SCALE = 6;
const STAR_GLOW_ALPHA = 0.35;

function drawPanels(ctx: CanvasRenderingContext2D, side: LyricScreen, colors: Rgb[]) {
  RIG.panelFx.fixtures.forEach((f, i) => {
    const rgb = colors[i];
    if (f.screen !== side || isOff(rgb)) return;
    ctx.fillStyle = rgba(rgb);
    ctx.shadowColor = rgba(rgb);
    ctx.shadowBlur = PANEL_GLOW_PX;
    ctx.fillRect(f.x, f.y, f.w, f.h);
  });
  ctx.shadowBlur = 0;
}

function drawStars(ctx: CanvasRenderingContext2D, side: LyricScreen, colors: Rgb[]) {
  RIG.starLed.fixtures.forEach((f, i) => {
    const rgb = colors[i];
    if (f.screen !== side || isOff(rgb)) return;
    const glow = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r * STAR_GLOW_SCALE);
    glow.addColorStop(0, rgba(rgb, STAR_GLOW_ALPHA));
    glow.addColorStop(1, rgba(rgb, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(f.x - f.r * STAR_GLOW_SCALE, f.y - f.r * STAR_GLOW_SCALE, f.r * STAR_GLOW_SCALE * 2, f.r * STAR_GLOW_SCALE * 2);
    ctx.fillStyle = rgba(rgb);
    ctx.beginPath();
    ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
    ctx.fill();
  });
}

// 3840×540 の横長の映像の、左半分（lyricA）か右半分（lyricB）を、帯に置く。lights を渡すと、上下の空きにパネルFX・スターLEDを描く
export function drawLyricScreen(ctx: CanvasRenderingContext2D, side: LyricScreen, frame: VideoFrame, lights?: LyricLights) {
  fillBlack(ctx);
  if (frame.kind === "none") drawNoVideo(ctx);
  else if (frame.kind === "frame") {
    const { video } = frame;
    const half = video.videoWidth / 2;
    ctx.globalAlpha = lights?.brightness ?? 1;
    ctx.drawImage(video, side === "lyricA" ? 0 : half, 0, half, video.videoHeight, 0, LYRIC_BAND.y, SCREEN_WIDTH, LYRIC_BAND.height);
    ctx.globalAlpha = 1;
  }
  if (!lights) return;
  drawPanels(ctx, side, lights.stage.panelFx);
  drawStars(ctx, side, lights.stage.starLed);
}

// モデルビデオの画面に、ステージ座標（メートル）を正面から見て描くときの尺度。y は topZ の高さが画面の上端
const MOVING_VIEW = { pxPerM: 200, topZ: 4.2 };
// 床の楕円の、奥行き方向のつぶし具合
const FLOOR_SQUASH = 0.25;
const MAX_BEAM_LENGTH_M = 30;
const BEAM_ALPHA = 0.35;

const viewX = (x: number) => SCREEN_WIDTH / 2 + x * MOVING_VIEW.pxPerM;
const viewY = (z: number) => (MOVING_VIEW.topZ - z) * MOVING_VIEW.pxPerM;

// 灯体から向きに伸ばした光の円錐と、床（z = 0）に当たる楕円を、加算合成で描く
function drawMovingBeams(ctx: CanvasRenderingContext2D, moving: MovingState[]) {
  ctx.globalCompositeOperation = "lighter";
  RIG.movingLed.fixtures.forEach(({ position: [px, , pz] }, i) => {
    const { pan, tilt, color, intensity } = moving[i];
    if (intensity === 0) return;
    const [dx, , dz] = beamDirection(pan, tilt);
    // 真横以上に倒れて床に届かないときは、長さを打ち切る
    const t = dz < 0 ? Math.min(-pz / dz, MAX_BEAM_LENGTH_M) : MAX_BEAM_LENGTH_M;
    const hitX = px + dx * t;
    const hitZ = Math.max(pz + dz * t, 0);
    const radius = t * Math.tan((RIG.movingLed.beamAngle / 2 * Math.PI) / 180);
    const fill = rgba(color, BEAM_ALPHA * intensity);

    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(viewX(px), viewY(pz));
    ctx.lineTo(viewX(hitX - radius), viewY(hitZ));
    ctx.lineTo(viewX(hitX + radius), viewY(hitZ));
    ctx.closePath();
    ctx.fill();
    if (hitZ === 0) {
      ctx.beginPath();
      ctx.ellipse(viewX(hitX), viewY(0), radius * MOVING_VIEW.pxPerM, radius * MOVING_VIEW.pxPerM * FLOOR_SQUASH, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  ctx.globalCompositeOperation = "source-over";
}

// moving を渡すと、上端の台から光を描く。照明入りの映像（Blender で焼き込み済み）のときは渡さない
export function drawMotionScreen(ctx: CanvasRenderingContext2D, frame: VideoFrame, moving?: MovingState[]) {
  fillBlack(ctx);
  if (frame.kind === "none") drawNoVideo(ctx);
  else if (frame.kind === "frame") ctx.drawImage(frame.video, 0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
  if (moving) drawMovingBeams(ctx, moving);
}
