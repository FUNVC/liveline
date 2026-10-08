import { formatTime } from "../shared/format";

export const RULER_H = 18;

// 目盛りを付ける区間。曲の中の経過時間を 0 から数える（ライブでは曲ごとに 1 つ）
export type RulerSegment = { startSec: number; durationSec: number };

// 秒数の目盛り。キャンバスは表示幅だけ持ち、スクロール位置に合わせて描き直す。zoom は 1 秒あたりの px
export function drawRuler(canvas: HTMLCanvasElement, segments: readonly RulerSegment[], zoom: number, scrollLeft: number, viewWidth: number) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = viewWidth * dpr;
  canvas.height = RULER_H * dpr;
  ctx.scale(dpr, dpr);
  ctx.fillStyle = "#1a1b1e";
  ctx.fillRect(0, 0, viewWidth, RULER_H);

  ctx.fillStyle = "#c1c2c5";
  ctx.strokeStyle = "#5c5f66";
  ctx.font = "10px sans-serif";
  // 目盛りの文字が詰まらない間隔（秒）を選ぶ
  const stepSec = [1, 2, 5, 10, 30, 60].find((s) => s * zoom >= 60) ?? 60;
  for (const { startSec, durationSec } of segments) {
    const first = Math.max(0, Math.floor((scrollLeft / zoom - startSec) / stepSec) * stepSec);
    for (let sec = first; sec <= durationSec; sec += stepSec) {
      const x = (startSec + sec) * zoom - scrollLeft;
      if (x > viewWidth) break;
      ctx.beginPath();
      ctx.moveTo(x + 0.5, RULER_H - 5);
      ctx.lineTo(x + 0.5, RULER_H);
      ctx.stroke();
      ctx.fillText(formatTime(sec * 1000), x + 3, 11);
    }
  }
}
