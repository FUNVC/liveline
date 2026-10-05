// 器具 1 台ぶんの色を、時刻 t（秒）と器具の位置 i から返す純関数。
// CH1〜4（明るさ・R・G・B）だけで表せるので、CH5 以降の挙動が違う器具でも共通で動く。
// speed は「1 秒あたりの回数」（点滅の Hz、チェイスの周回数、虹の周期数）。

export type Rgb = [number, number, number];

export const EFFECT_NAMES = ["solid", "flash", "blackout", "chase", "wave", "rainbow"] as const;
export type EffectName = (typeof EFFECT_NAMES)[number];

export const EFFECT_LABELS: Record<EffectName, string> = {
  solid: "全台同色",
  flash: "点滅",
  blackout: "ブラックアウト",
  chase: "チェイス",
  wave: "ウェーブ",
  rainbow: "レインボー",
};

export type Effect = {
  name: EffectName;
  speed: number;
  color: Rgb;
  // 0〜1
  brightness: number;
};

const BLACK: Rgb = [0, 0, 0];

// h は 0〜1
function hsvToRgb(h: number): Rgb {
  const k = (n: number) => (n + h * 6) % 6;
  const f = (n: number) => 1 - Math.max(0, Math.min(k(n), 4 - k(n), 1));
  return [f(5) * 255, f(3) * 255, f(1) * 255];
}

const scale = ([r, g, b]: Rgb, v: number): Rgb => [r * v, g * v, b * v];

// 負の値でも 0 以上 n 未満に収める
const mod = (x: number, n: number) => ((x % n) + n) % n;

const RENDERERS: Record<EffectName, (effect: Effect, t: number, i: number, n: number) => Rgb> = {
  solid: ({ color }) => color,
  flash: ({ color, speed }, t) => (Math.floor(t * speed * 2) % 2 === 0 ? color : BLACK),
  blackout: () => BLACK,
  // 光が端から端へ流れ、後ろに尾を引く
  chase: ({ color, speed }, t, i, n) => scale(color, Math.max(0, 1 - mod(t * speed * n - i, n) / 3)),
  // 明るさの波が器具の並びに沿って流れる
  wave: ({ color, speed }, t, i, n) => scale(color, (Math.sin(2 * Math.PI * (t * speed - i / n)) + 1) / 2),
  rainbow: ({ speed }, t, i, n) => hsvToRgb(mod(t * speed + i / n, 1)),
};

export function renderEffect(effect: Effect, t: number, i: number, n: number): Rgb {
  const rgb = RENDERERS[effect.name](effect, t, i, n);
  return rgb.map((v) => Math.round(Math.max(0, Math.min(255, v * effect.brightness)))) as Rgb;
}
