// 光の色を見せる小さな四角。送信中の色の表示と、照明タブのプレビューで共通に使う

import type { Rgb } from "@liveline/shared";
import { forwardRef, type HTMLAttributes } from "react";

export const rgbCss = ([r, g, b]: Rgb) => `rgb(${r}, ${g}, ${b})`;

/** 色 rgb に明るさ k（0〜1）を掛けた色 */
export const scaleRgb = (rgb: Rgb, k: number) => rgb.map((v) => Math.round(v * k)) as Rgb;

/** 毎フレーム描き直す側が、React の再描画を通さずに色を書き換えるときに使う */
export function paintSwatch(el: HTMLElement, rgb: Rgb) {
  el.style.background = rgbCss(rgb);
  el.title = `R ${rgb[0]} / G ${rgb[1]} / B ${rgb[2]}`;
}

export const Swatch = forwardRef<HTMLDivElement, { rgb?: Rgb } & HTMLAttributes<HTMLDivElement>>(function Swatch({ rgb = [0, 0, 0], ...props }, ref) {
  return (
    <div
      ref={ref}
      {...props}
      style={{ width: 18, height: 18, borderRadius: 3, background: rgbCss(rgb), border: "1px solid var(--mantine-color-dark-3)", ...props.style }}
    />
  );
});
