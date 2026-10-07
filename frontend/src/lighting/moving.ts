// ムービングLED 1 台の向きと色を、演出と時刻から決める純関数。

import type { LightingData, MovingEffect, Rgb } from "@liveline/shared";
import { renderEffect, slotOf } from "./effects";
import { RIG } from "./rig";
import { compileLanes, type Track, type TrackHit } from "./track";

export type MovingState = {
  pan: number;
  tilt: number;
  // 色だけ（いちばん強い成分が 255。消灯は 0,0,0）
  color: Rgb;
  // 明るさだけ（0〜1）。color には明るさを入れないので、掛け合わせても二重に暗くならない
  intensity: number;
};

export const MOVING_OFF: MovingState = { pan: 0, tilt: 0, color: [0, 0, 0], intensity: 0 };

const rad = (deg: number) => (deg * Math.PI) / 180;

/** bars は演出が始まってからの小節数、i は台の順番、n は台数 */
export function movingAt(effect: MovingEffect, bars: number, i: number, n: number): MovingState {
  const rgb = renderEffect(effect, bars, i, n);
  const intensity = Math.max(...rgb) / 255;
  const color: Rgb = intensity === 0 ? [0, 0, 0] : (rgb.map((v) => Math.round(v / intensity)) as Rgb);

  // 向きは、台ごとの位相のずらし方に使う（right なら左の台から順に遅れる）
  const { k, m } = slotOf(effect.direction, i, n);
  const angle = 2 * Math.PI * (bars * effect.speed - k / m);
  let { pan, tilt } = effect;
  if (effect.motion === "sweep") pan += effect.range * Math.sin(angle);
  else if (effect.motion === "circle") {
    pan += effect.range * Math.cos(angle);
    tilt += effect.range * Math.sin(angle);
  }
  return { pan, tilt, color, intensity };
}

/** pan・tilt（度）から決まる、光の向き（単位ベクトル）。ステージ座標で x が右、y が奥、z が上 */
export function beamDirection(pan: number, tilt: number): [x: number, y: number, z: number] {
  return [Math.sin(rad(tilt)) * Math.sin(rad(pan)), -Math.sin(rad(tilt)) * Math.cos(rad(pan)), -Math.cos(rad(tilt))];
}

// 向きを変えるときの速さの上限（度/秒）。pan・tilt はそれぞれ別のモーターなので、軸ごとに制限する
export const MOVING_MAX_SPEED = 120;
// 向きの履歴を作る刻み（秒）
const PATH_STEP = 1 / 60;
// 止まる動作の先頭を先読みする長さ（秒）。向きの差が最大でも、この間に動き終えられる広さにする
const LOOKAHEAD_STEPS = Math.ceil(6 / PATH_STEP);

export type MovingPath = { at(posSec: number): MovingState[] };

type Aim = { pan: number; tilt: number };

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * 演出が切り替わっても、向きが MOVING_MAX_SPEED を超えて動かないようにした、全台の状態。
 * 速度制限は前の向きに依存するので、曲の頭から刻みごとに計算して覚える。
 * 同じ位置からは必ず同じ値が返るので、シークしても結果は変わらない。
 * 止まる動作（fixed）のブロックの手前では、先頭の時刻にちょうど向きが合うように、ぎりぎりのところから最高速度で向きを変え始める
 * （前のブロックの動きや消灯中の時間を使う）。間に合わないときは、最高速度で向かって遅れて着く。
 * 演出が最初に現れた台は、その向きから始める。演出がない間は、直前の向きで止まる（消灯しているので見えない）
 */
export function createMovingPath(track: Track<MovingEffect>, n: number): MovingPath {
  const aims: (Aim | null)[][] = [];
  let current: (Aim | null)[] = Array(n).fill(null);

  // fixed のブロックの先頭の刻み。ブロックが変わると演出が始まってからの小節数（bars）が戻ることで見つける
  const starts: { step: number; hit: TrackHit<MovingEffect> }[] = [];
  let scanned = 0;
  let prevBars: number | null = null;
  let nextStart = 0;

  const upcomingStart = (step: number) => {
    for (; scanned <= step + LOOKAHEAD_STEPS; scanned++) {
      const hit = track.at(scanned * PATH_STEP);
      if (hit?.effect.motion === "fixed" && (prevBars === null || hit.bars < prevBars)) starts.push({ step: scanned, hit });
      prevBars = hit ? hit.bars : null;
    }
    while (nextStart < starts.length && starts[nextStart].step <= step) nextStart++;
    return starts[nextStart];
  };

  const extendTo = (k: number) => {
    while (aims.length <= k) {
      const step = aims.length;
      const hit = track.at(step * PATH_STEP);
      const next = upcomingStart(step);
      const limit = MOVING_MAX_SPEED * PATH_STEP;
      current = current.map((from, i) => {
        const own = hit ? movingAt(hit.effect, hit.bars, i, n) : null;
        if (!from) return own && { pan: own.pan, tilt: own.tilt };
        let want: Aim = own ?? from;
        if (next) {
          // 次の先頭の向きから、残り時間で動ける範囲の外には出ない
          const goal = movingAt(next.hit.effect, next.hit.bars, i, n);
          const slack = MOVING_MAX_SPEED * (next.step - step) * PATH_STEP;
          want = { pan: clamp(want.pan, goal.pan - slack, goal.pan + slack), tilt: clamp(want.tilt, goal.tilt - slack, goal.tilt + slack) };
        }
        return { pan: from.pan + clamp(want.pan - from.pan, -limit, limit), tilt: from.tilt + clamp(want.tilt - from.tilt, -limit, limit) };
      });
      aims.push(current);
    }
  };

  return {
    at(posSec) {
      const t = Math.max(posSec, 0) / PATH_STEP;
      const k = Math.floor(t);
      extendTo(k + 1);
      const frac = t - k;
      const hit = track.at(posSec);
      return Array.from({ length: n }, (_, i) => {
        const a = aims[k][i];
        const b = aims[k + 1][i];
        const aim = a && b ? { pan: a.pan + (b.pan - a.pan) * frac, tilt: a.tilt + (b.tilt - a.tilt) * frac } : (b ?? a);
        const target = hit ? movingAt(hit.effect, hit.bars, i, n) : MOVING_OFF;
        return aim ? { ...target, ...aim } : target;
      });
    },
  };
}

export type MovingLedSheet = {
  format: "liveline-moving-led";
  version: 1;
  fps: number;
  frameCount: number;
  beamAngle: number;
  fixtures: { id: string; position: [number, number, number]; frames: [pan: number, tilt: number, r: number, g: number, b: number, intensity: number][] }[];
};

const round = (v: number, digits: number) => Number(v.toFixed(digits));

/**
 * Blender 向けの指示。モデルビデオの k フレーム目の曲の位置は k / fps − offsetSec。
 * 曲の頭より前と、曲の尺以降は消灯にする。向きはプレビューと同じ、速度制限を通したもの
 */
export function movingLedSheet(
  data: Pick<LightingData, "beats" | "beatsPerBar" | "lanes">,
  { fps, frameCount, offsetSec, songDurationSec }: { fps: number; frameCount: number; offsetSec: number; songDurationSec: number },
): MovingLedSheet {
  const { movingPath } = compileLanes(data);
  const fixtures = RIG.movingLed.fixtures.map(({ id, position }) => ({ id, position, frames: [] as MovingLedSheet["fixtures"][number]["frames"] }));
  for (let k = 0; k < frameCount; k++) {
    const sec = k / fps - offsetSec;
    const lit = sec >= 0 && sec < songDurationSec;
    const states = movingPath.at(sec);
    fixtures.forEach(({ frames }, i) => {
      const { pan, tilt, color, intensity } = lit ? states[i] : { ...states[i], color: [0, 0, 0], intensity: 0 };
      frames.push([round(pan, 3), round(tilt, 3), color[0], color[1], color[2], round(intensity, 4)]);
    });
  }
  return { format: "liveline-moving-led", version: 1, fps, frameCount, beamAngle: RIG.movingLed.beamAngle, fixtures };
}
