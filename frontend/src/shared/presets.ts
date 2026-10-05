// 映像のプリセット。見た目の違いはここのデータだけで決まり、描画は renderer.ts が共通で行う
export type FontId = "noto-sans" | "zen-maru" | "shippori";

export const FONTS: Record<FontId, { label: string; family: string }> = {
  "noto-sans": { label: "Noto Sans JP（ゴシック）", family: "Noto Sans JP" },
  "zen-maru": { label: "Zen Maru Gothic（丸ゴシック）", family: "Zen Maru Gothic" },
  shippori: { label: "Shippori Mincho（明朝）", family: "Shippori Mincho" },
};

export type Gradient = { top: string; bottom: string };

export type Preset = {
  name: string;
  font: FontId;
  background: Gradient;
  // サビの間の背景。通常の背景から滑らかに切り替わる
  chorusBackground: Gradient;
  text: string;
  highlight: string;
  chorusHighlight: string;
  outline: string | null;
  // wipe: 歌った分だけ色が変わる / pop: 歌った文字から順に現れる / static: 行ごとに現れるだけ
  mode: "wipe" | "pop" | "static";
  // 登場・退場の動き
  motion: "slide" | "fade" | "zoom";
  // 文字の大きさ（短辺に対する割合）と、サビのときの倍率
  fontScale: number;
  chorusScale: number;
  // 歌詞の縦位置（画面の高さに対する割合）
  y: number;
  leadMs: number;
  holdMs: number;
};

export const PRESETS = {
  karaoke: {
    name: "カラオケ",
    font: "noto-sans",
    background: { top: "#0f1b3d", bottom: "#05080f" },
    chorusBackground: { top: "#4a1747", bottom: "#12040f" },
    text: "#ffffff",
    highlight: "#4dd6ff",
    chorusHighlight: "#ff6fb1",
    outline: "#000000",
    mode: "wipe",
    motion: "slide",
    fontScale: 0.075,
    chorusScale: 1.12,
    y: 0.5,
    leadMs: 350,
    holdMs: 300,
  },
  pop: {
    name: "ポップ",
    font: "zen-maru",
    background: { top: "#fff3d6", bottom: "#ffd0dc" },
    chorusBackground: { top: "#ffe066", bottom: "#ff8fab" },
    text: "#3a2a4d",
    highlight: "#3a2a4d",
    chorusHighlight: "#c9184a",
    outline: "#ffffff",
    mode: "pop",
    motion: "zoom",
    fontScale: 0.085,
    chorusScale: 1.15,
    y: 0.5,
    leadMs: 200,
    holdMs: 300,
  },
  minimal: {
    name: "ミニマル",
    font: "shippori",
    background: { top: "#111111", bottom: "#000000" },
    chorusBackground: { top: "#2a2110", bottom: "#000000" },
    text: "#f2efe8",
    highlight: "#f2efe8",
    chorusHighlight: "#f5d77a",
    outline: null,
    mode: "static",
    motion: "fade",
    fontScale: 0.065,
    chorusScale: 1.08,
    y: 0.5,
    leadMs: 400,
    holdMs: 400,
  },
} as const satisfies Record<string, Preset>;

export type PresetId = keyof typeof PRESETS;

export const ASPECTS = {
  "16:9": { label: "16:9（横）", w: 16, h: 9 },
  // リリック映像を投影するプロジェクター（1920×1200）の比率
  "16:10": { label: "16:10（横）", w: 16, h: 10 },
  "9:16": { label: "9:16（縦）", w: 9, h: 16 },
  "1:1": { label: "1:1（正方形）", w: 1, h: 1 },
} as const;

export type AspectId = keyof typeof ASPECTS;
export type Resolution = 720 | 1080 | 1200;

export type VideoSettings = {
  preset: PresetId;
  // プリセットの既定のフォントから変えるとき
  font?: FontId;
  aspect: AspectId;
  // 短辺のピクセル数
  resolution: Resolution;
  fps: 30 | 60;
};

export const DEFAULT_VIDEO: VideoSettings = { preset: "karaoke", aspect: "16:9", resolution: 1080, fps: 30 };

// 解像度は短辺で決める。H.264 が扱いやすいよう、長辺は偶数にそろえる
export function videoSize(aspect: AspectId, resolution: Resolution): { width: number; height: number } {
  const a = ASPECTS[aspect];
  const short = resolution;
  const long = Math.round(((short * Math.max(a.w, a.h)) / Math.min(a.w, a.h)) / 2) * 2;
  return a.w >= a.h ? { width: long, height: short } : { width: short, height: long };
}
