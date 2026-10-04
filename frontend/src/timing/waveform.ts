import { formatTime } from "../shared/format";
import { PEAK_BUCKET_MS } from "./peaks";

export const RULER_H = 18;
export const WAVE_H = 80;
export const CANVAS_H = RULER_H + WAVE_H;

// 波形と目盛り。キャンバスは表示幅だけ持ち、スクロール位置に合わせて描き直す。zoom は 1 秒あたりの px
export function drawWaveform(
  canvas: HTMLCanvasElement,
  peaks: Float32Array | null,
  zoom: number,
  scrollLeft: number,
  viewWidth: number,
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const pxPerMs = zoom / 1000;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = viewWidth * dpr;
  canvas.height = CANVAS_H * dpr;
  ctx.scale(dpr, dpr);
  ctx.fillStyle = "#1a1b1e";
  ctx.fillRect(0, 0, viewWidth, CANVAS_H);

  if (peaks) {
    ctx.fillStyle = "#748ffc";
    const mid = RULER_H + WAVE_H / 2;
    for (let x = 0; x < viewWidth; x++) {
      const from = Math.floor((scrollLeft + x) / pxPerMs / PEAK_BUCKET_MS);
      const to = Math.max(from + 1, Math.floor((scrollLeft + x + 1) / pxPerMs / PEAK_BUCKET_MS));
      let max = 0;
      for (let i = from; i < to && i < peaks.length; i++) max = Math.max(max, peaks[i]);
      const h = Math.max(1, max * WAVE_H);
      ctx.fillRect(x, mid - h / 2, 1, h);
    }
  }

  ctx.fillStyle = "#c1c2c5";
  ctx.strokeStyle = "#5c5f66";
  ctx.font = "10px sans-serif";
  // 目盛りの文字が詰まらない間隔（秒）を選ぶ
  const stepSec = [1, 2, 5, 10, 30, 60].find((s) => s * zoom >= 60) ?? 60;
  const firstSec = Math.floor(scrollLeft / zoom / stepSec) * stepSec;
  for (let sec = firstSec; sec * zoom < scrollLeft + viewWidth; sec += stepSec) {
    const x = sec * zoom - scrollLeft;
    ctx.beginPath();
    ctx.moveTo(x + 0.5, RULER_H - 5);
    ctx.lineTo(x + 0.5, RULER_H);
    ctx.stroke();
    ctx.fillText(formatTime(sec * 1000), x + 3, 11);
  }
}
