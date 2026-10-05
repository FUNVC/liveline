// 器具1台ぶんの色を、時刻 t（秒）と器具の位置 i から返す純関数。
// CH1〜4（明るさ・R・G・B）だけを使うので、CH5 以降の挙動が違う器具でも共通で動く。
// speed は「1秒あたりの回数」（点滅の Hz、チェイスの周回数、虹の周期数）。

const BLACK = [0, 0, 0];

function hsvToRgb(h) {
  const k = (n) => (n + h * 6) % 6;
  const f = (n) => 1 - Math.max(0, Math.min(k(n), 4 - k(n), 1));
  return [f(5), f(3), f(1)].map((v) => v * 255);
}

const scale = ([r, g, b], v) => [r * v, g * v, b * v];

const EFFECTS = {
  // フェーダー操作に戻す。値は呼び出し側で使わない
  manual: () => BLACK,
  blackout: () => BLACK,
  solid: ({ color }) => color,
  flash: ({ color, speed }, t) => (Math.floor(t * speed * 2) % 2 === 0 ? color : BLACK),
  // 光が端から端へ流れ、後ろに尾を引く
  chase: ({ color, speed }, t, i, n) => {
    const distance = (((t * speed * n - i) % n) + n) % n;
    return scale(color, Math.max(0, 1 - distance / 3));
  },
  // 明るさの波が器具の並びに沿って流れる
  wave: ({ color, speed }, t, i, n) =>
    scale(color, (Math.sin(2 * Math.PI * (t * speed - i / n)) + 1) / 2),
  rainbow: ({ speed }, t, i, n) => hsvToRgb((((t * speed + i / n) % 1) + 1) % 1),
};

export const EFFECT_NAMES = Object.keys(EFFECTS);

export function render(effect, t, i, n) {
  const rgb = EFFECTS[effect.name](effect, t, i, n);
  return rgb.map((v) => Math.round(Math.max(0, Math.min(255, v * effect.brightness))));
}
