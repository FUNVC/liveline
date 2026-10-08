// 照明の配置定義。プレビュー・出力画面・Blender 書き出しがここを見る

import { FIXTURE_IDS, type LightGroup } from "@liveline/shared";

// リリックビデオ（ライブ 2 画面ぶんの横長 1 本）の大きさ
export const LYRIC_SIZE = [3840, 540];

// リリックビデオの各画面（1920×1080）で、映像を置く帯
export const LYRIC_BAND = { y: 270, height: 540 };

export type LyricScreen = "lyricA" | "lyricB";

// パネルFX。slot は演出に渡す並び順（左の画面の左端 → 右の画面の右端）で、上下の列で同じ slot は同じ色になる
export type PanelFixture = { screen: LyricScreen; x: number; y: number; w: number; h: number; slot: number };
export type StarFixture = { screen: LyricScreen; x: number; y: number; r: number };
export type MovingFixture = { id: string; position: [x: number, y: number, z: number] };

// 画面 1 枚の上または下の列に並ぶパネルの数
const PANELS_PER_ROW = 4;
export const PANEL_SLOTS = PANELS_PER_ROW * 2;
const PANEL = { w: 420, h: 120, gap: 60 };
const SCREEN_W = 1920;
// 上下の空きの高さ
const MARGIN_H = LYRIC_BAND.y;

const SCREENS: LyricScreen[] = ["lyricA", "lyricB"];

const panels: PanelFixture[] = SCREENS.flatMap((screen, s) =>
  [(MARGIN_H - PANEL.h) / 2, LYRIC_BAND.y + LYRIC_BAND.height + (MARGIN_H - PANEL.h) / 2].flatMap((y) =>
    Array.from({ length: PANELS_PER_ROW }, (_, col) => ({
      screen,
      x: (SCREEN_W - (PANELS_PER_ROW * PANEL.w + (PANELS_PER_ROW - 1) * PANEL.gap)) / 2 + col * (PANEL.w + PANEL.gap),
      y,
      w: PANEL.w,
      h: PANEL.h,
      slot: s * PANELS_PER_ROW + col,
    })),
  ),
);

// 数行で書ける種つきの乱数。プレビューと出力画面で同じ位置にするために使う
function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 上下・左右の空き 4 か所に 12 個ずつ
const STARS_PER_AREA = 12;
const STAR_SEED = 20240601;

function makeStars(): StarFixture[] {
  const random = mulberry32(STAR_SEED);
  const stars = SCREENS.flatMap((screen) =>
    [0, LYRIC_BAND.y + LYRIC_BAND.height].flatMap((top) =>
      Array.from({ length: STARS_PER_AREA }, () => ({
        screen,
        x: random() * SCREEN_W,
        y: top + random() * MARGIN_H,
        r: 2 + random() * 2,
      })),
    ),
  );
  // 演出に渡す並び順は、左の画面の左端 → 右の画面の右端
  const globalX = (s: StarFixture) => (s.screen === "lyricA" ? 0 : SCREEN_W) + s.x;
  return stars.sort((a, b) => globalX(a) - globalX(b));
}

export const RIG = {
  parLight: { label: "LEDパーライト", count: FIXTURE_IDS.length },
  panelFx: { label: "パネルFX", fixtures: panels },
  starLed: { label: "スターLED", fixtures: makeStars() },
  // position はステージ座標（メートル）。x は + がカメラから見て右、y は + が奥、z は + が上で、床は z = 0
  movingLed: {
    label: "ムービングLED",
    beamAngle: 15,
    fixtures: [-3, -1, 1, 3].map((x, i): MovingFixture => ({ id: `m${i + 1}`, position: [x, 0, 4] })),
  },
};

// 演出に渡す「台の数」。どのグループも、この数で並び順 i を割る
export const GROUP_SIZE: Record<LightGroup, number> = {
  parLight: RIG.parLight.count,
  panelFx: PANEL_SLOTS,
  starLed: RIG.starLed.fixtures.length,
  movingLed: RIG.movingLed.fixtures.length,
};
