// 映像のプリセット。見た目の違いはここのデータだけで決まり、描画は renderer.ts が共通で行う
export type FontId = "noto-sans" | "zen-maru" | "shippori" | "klee";

// weight は読み込んである太さ。Klee One は 600 までしかない
export const FONTS: Record<FontId, { label: string; family: string; weight: string }> = {
  "noto-sans": { label: "Noto Sans JP（ゴシック）", family: "Noto Sans JP", weight: "700" },
  "zen-maru": { label: "Zen Maru Gothic（丸ゴシック）", family: "Zen Maru Gothic", weight: "700" },
  shippori: { label: "Shippori Mincho（明朝）", family: "Shippori Mincho", weight: "700" },
  klee: { label: "Klee One（手書き風）", family: "Klee One", weight: "600" },
};

export type Gradient = { top: string; bottom: string };

// grid: 奥へ流れる床の格子と地平線の太陽 / rays: 回る放射光 / bokeh: 浮かび上がる光の玉 / warp: 中心から飛び出す星
export type Backdrop = "grid" | "rays" | "bokeh" | "warp";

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
  // wipe: 歌った分だけ色が変わる / pop: 歌った文字から順に現れる / static: 行ごとに現れるだけ /
  // fly: 文字がばらばらの方向から飛んできて歌い始めに着地する / slam: 文字が手前から叩きつけられる /
  // flicker: 消えたネオン管のように薄く見えていて、歌うと点滅しながら点く /
  // drop: 文字が上から落ちてきて、歌い始めに着地して弾む / write: ペン先が輪郭を先になぞり、歌うとインクが染みて塗られる
  mode: "wipe" | "pop" | "static" | "fly" | "slam" | "flicker" | "drop" | "write";
  // 登場・退場の動き。scatter は退場のときに文字がばらばらに飛び散る、fall は文字が順に下へ落ちていく
  motion: "slide" | "fade" | "zoom" | "scatter" | "fall";
  // 文字の後ろで動く背景
  backdrop?: Backdrop;
  // 歌った文字の色を、文字ごと・時間ごとに虹色に変える
  rainbow?: boolean;
  // 文字が波打つ振れ幅（文字の大きさに対する割合）
  wave?: number;
  // 歌った文字から飛び散る粒の数
  sparks?: number;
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
  kinetic: {
    name: "キネティック",
    font: "noto-sans",
    background: { top: "#ffd400", bottom: "#ff9f00" },
    chorusBackground: { top: "#ff3b3b", bottom: "#b3001b" },
    text: "#111111",
    highlight: "#111111",
    chorusHighlight: "#ffffff",
    outline: null,
    mode: "fly",
    motion: "scatter",
    fontScale: 0.09,
    chorusScale: 1.15,
    y: 0.5,
    // 最初の文字が飛んでくる時間より長くする
    leadMs: 450,
    holdMs: 450,
    backdrop: "rays",
  },
  sparkle: {
    name: "スパークル",
    font: "zen-maru",
    background: { top: "#141e46", bottom: "#050818" },
    chorusBackground: { top: "#3d1460", bottom: "#0c0418" },
    text: "#ffffff",
    highlight: "#ffffff",
    chorusHighlight: "#ffffff",
    outline: "#1a1030",
    mode: "pop",
    motion: "zoom",
    fontScale: 0.08,
    chorusScale: 1.12,
    y: 0.5,
    leadMs: 250,
    holdMs: 400,
    backdrop: "bokeh",
    rainbow: true,
    wave: 0.08,
    sparks: 8,
  },
  drop: {
    name: "ドロップ",
    font: "zen-maru",
    background: { top: "#bde8ff", bottom: "#eef9ff" },
    chorusBackground: { top: "#ffd1e6", bottom: "#fff2f8" },
    text: "#2d3a8c",
    highlight: "#2d3a8c",
    chorusHighlight: "#e0306d",
    outline: "#ffffff",
    mode: "drop",
    motion: "fall",
    fontScale: 0.085,
    chorusScale: 1.12,
    y: 0.5,
    // 最初の文字が落ちてくる時間より長くする
    leadMs: 500,
    holdMs: 500,
  },
  handwriting: {
    name: "手書き",
    font: "klee",
    background: { top: "#fbfaf5", bottom: "#eeebe0" },
    chorusBackground: { top: "#fff3df", bottom: "#f3dfbf" },
    text: "#2a2a2a",
    highlight: "#2a2a2a",
    chorusHighlight: "#c0392b",
    outline: null,
    mode: "write",
    motion: "fade",
    fontScale: 0.08,
    chorusScale: 1.08,
    y: 0.5,
    // ペン先が歌より先に進む分も含めて、余裕を持たせる
    leadMs: 450,
    holdMs: 450,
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
