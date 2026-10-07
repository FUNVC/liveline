// 文字の後ろで動く背景。毎フレーム描き直し、位置は時刻と番号だけで決める（motion.ts と同じ理由）
import type { ColorSource, Graphics } from "pixi.js";
import type { Backdrop } from "../shared/presets";
import { hash01 } from "./motion";

// chorus はサビの度合い（0〜1）。サビでは明るく・派手にする
export function drawBackdrop(
  g: Graphics,
  kind: Backdrop,
  tMs: number,
  w: number,
  h: number,
  chorus: number,
  color: ColorSource,
): void {
  g.clear();
  // 線の太さは 1080p を基準に、解像度に合わせて変える
  const px = Math.min(w, h) / 1080;
  if (kind === "grid") grid(g, tMs, w, h, px, chorus, color);
  else if (kind === "rays") rays(g, tMs, w, h, chorus, color);
  else if (kind === "bokeh") bokeh(g, tMs, w, h, chorus, color);
  else warp(g, tMs, w, h, px, chorus, color);
}

function grid(g: Graphics, tMs: number, w: number, h: number, px: number, chorus: number, color: ColorSource) {
  const horizon = h * 0.62;
  const cx = w / 2;
  g.arc(cx, horizon, Math.min(w, h) * 0.24, Math.PI, 0)
    .closePath()
    .fill({ color, alpha: 0.22 + 0.2 * chorus });
  g.moveTo(0, horizon).lineTo(w, horizon).stroke({ color, alpha: 0.9, width: 3 * px });
  // 横線は手前へ流れ、地平線に近いほど詰まって細く暗くなる
  const rows = 14;
  const phase = ((tMs / 1000) * 0.8) % 1;
  for (let k = 0; k < rows; k++) {
    const p = (k + phase) / rows;
    const y = horizon + (h - horizon) * p * p;
    g.moveTo(0, y).lineTo(w, y).stroke({ color, alpha: 0.15 + 0.6 * p, width: (1 + 2 * p) * px });
  }
  for (let j = -14; j <= 14; j++) {
    g.moveTo(cx + j * w * 0.012, horizon)
      .lineTo(cx + j * w * 0.16, h)
      .stroke({ color, alpha: 0.45, width: 1.5 * px });
  }
}

function rays(g: Graphics, tMs: number, w: number, h: number, chorus: number, color: ColorSource) {
  const cx = w / 2;
  const cy = h / 2;
  const len = Math.hypot(w, h);
  const n = 12;
  const half = (Math.PI / n) * 0.45;
  const rotation = tMs * 0.00012;
  for (let i = 0; i < n; i++) {
    const a = rotation + (i * Math.PI * 2) / n;
    g.moveTo(cx, cy)
      .lineTo(cx + Math.cos(a - half) * len, cy + Math.sin(a - half) * len)
      .lineTo(cx + Math.cos(a + half) * len, cy + Math.sin(a + half) * len)
      .closePath()
      .fill({ color, alpha: 0.08 + 0.12 * chorus });
  }
}

function bokeh(g: Graphics, tMs: number, w: number, h: number, chorus: number, color: ColorSource) {
  const m = Math.min(w, h);
  for (let i = 0; i < 36; i++) {
    const r = m * (0.02 + 0.06 * hash01(i, 3));
    const span = h + 2 * r;
    const speed = h * (0.02 + 0.05 * hash01(i, 4));
    // 下から上へ浮かび、上で消えたら下から出直す
    const y = h + r - ((hash01(i, 2) * span + (tMs / 1000) * speed) % span);
    const x = hash01(i, 1) * w + Math.sin(tMs * 0.0005 + i) * m * 0.03;
    const twinkle = 0.6 + 0.4 * Math.sin(tMs * 0.002 + i * 1.7);
    g.circle(x, y, r).fill({ color, alpha: (0.05 + 0.1 * hash01(i, 5)) * (1 + chorus) * twinkle });
  }
}

function warp(g: Graphics, tMs: number, w: number, h: number, px: number, chorus: number, color: ColorSource) {
  const cx = w / 2;
  const cy = h / 2;
  const reach = Math.hypot(w, h) / 2;
  // サビでは尾を伸ばして速く見せる。速さそのものを変えると、切り替わりで星の位置が飛ぶため
  const tail = 0.08 + 0.3 * chorus;
  for (let i = 0; i < 160; i++) {
    const a = hash01(i, 1) * Math.PI * 2;
    const z = (hash01(i, 2) + (tMs / 1000) * 0.35) % 1;
    const d = reach * z ** 2.2;
    const from = d * (1 - tail);
    g.moveTo(cx + Math.cos(a) * from, cy + Math.sin(a) * from)
      .lineTo(cx + Math.cos(a) * d, cy + Math.sin(a) * d)
      .stroke({ color, alpha: Math.min(z * 1.5, 1), width: (0.5 + 2.5 * z) * px });
  }
}
