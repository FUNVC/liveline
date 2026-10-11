import type { MovingEffect } from "@liveline/shared";
import { describe, expect, it } from "vitest";
import { beamDirection, createMovingPath, movingAt, movingLedSheet, MOVING_MAX_SPEED } from "./moving";
import { splitBeats } from "./editing";
import type { Track } from "./track";

const base: MovingEffect = {
  envelope: "hold",
  select: "all",
  direction: "right",
  palette: "single",
  speed: 1,
  color: [255, 100, 0],
  color2: [0, 100, 255],
  pulseOn: false,
  pulseSpeed: 4, colorRhythm: 0,
  brightness: 1,
  motion: "fixed",
  pan: 10,
  tilt: 30,
  range: 20,
};

describe("movingAt", () => {
  it("fixed は pan・tilt のまま", () => {
    const { pan, tilt } = movingAt(base, 0.7, 0, 4);
    expect([pan, tilt]).toEqual([10, 30]);
  });

  it("sweep は pan ± range の間を往復する", () => {
    const sweep = { ...base, motion: "sweep" as const };
    expect(movingAt(sweep, 0.25, 0, 4).pan).toBeCloseTo(30);
    expect(movingAt(sweep, 0.75, 0, 4).pan).toBeCloseTo(-10);
    expect(movingAt(sweep, 0.25, 0, 4).tilt).toBe(30);
  });

  it("circle は pan・tilt を中心に半径 range で回る", () => {
    const circle = { ...base, motion: "circle" as const };
    const start = movingAt(circle, 0, 0, 4);
    expect([start.pan, start.tilt]).toEqual([30, 30]);
    const quarter = movingAt(circle, 0.25, 0, 4);
    expect(quarter.pan).toBeCloseTo(10);
    expect(quarter.tilt).toBeCloseTo(50);
  });

  it("向きに沿って、台ごとに位相が遅れる", () => {
    const sweep = { ...base, motion: "sweep" as const };
    // 4 台で right なら、2 台目は 1/4 周期遅れる
    expect(movingAt(sweep, 0.5, 1, 4).pan).toBeCloseTo(movingAt(sweep, 0.25, 0, 4).pan);
  });

  it("明るさは intensity にだけ入り、color は最も強い成分が 255 になる", () => {
    const half = movingAt({ ...base, brightness: 0.5 }, 0, 0, 4);
    expect(half.intensity).toBeCloseTo(0.5, 2);
    expect(half.color).toEqual([255, 100, 0]);
  });

  it("消灯のときは color も 0,0,0", () => {
    expect(movingAt({ ...base, brightness: 0 }, 0, 0, 4)).toMatchObject({ intensity: 0, color: [0, 0, 0] });
  });
});

describe("beamDirection", () => {
  it("tilt 0 は pan によらず真下", () => {
    for (const pan of [0, 45, 120]) {
      const [x, y, z] = beamDirection(pan, 0);
      expect([Math.abs(x), Math.abs(y), z]).toEqual([0, 0, -1]);
    }
  });

  it("pan 0 で tilt を増やすと、カメラ側（y が負）へ倒れる", () => {
    const [x, y, z] = beamDirection(0, 30);
    expect(x).toBeCloseTo(0);
    expect(y).toBeCloseTo(-0.5);
    expect(z).toBeCloseTo(-Math.cos(Math.PI / 6));
  });

  it("pan を増やすと、カメラから見て右へ回る", () => {
    expect(beamDirection(90, 30)[0]).toBeCloseTo(0.5);
  });
});

describe("createMovingPath", () => {
  // 1 秒の時点で、pan 0 から pan 90 に切り替わる演出（bars はブロックの先頭から数える）
  const track: Track<MovingEffect> = {
    at: (sec) => (sec < 1 ? { effect: { ...base, pan: 0, tilt: 0 }, bars: sec } : { effect: { ...base, pan: 90, tilt: 0 }, bars: sec - 1 }),
  };
  const slow: Track<MovingEffect> = {
    at: (sec) => (sec < 1 ? { effect: { ...base, pan: 0, tilt: 0 }, bars: sec } : { effect: { ...base, motion: "sweep", pan: 90, tilt: 0, range: 0 }, bars: sec - 1 }),
  };
  const pan = (path: ReturnType<typeof createMovingPath>, sec: number) => path.at(sec)[0].pan;

  it("切り替わっても、速度の上限を超えずに向きを変える", () => {
    const path = createMovingPath(slow, 4);
    expect(pan(path, 0.9)).toBe(0);
    expect(pan(path, 1 + 0.25)).toBeCloseTo(MOVING_MAX_SPEED * 0.25, -1);
    expect(pan(path, 1 + 90 / MOVING_MAX_SPEED + 0.1)).toBeCloseTo(90);
  });

  it("止まる動作に切り替わる手前で、速度の上限のまま向きを変え始め、切り替わる時点で合っている", () => {
    const path = createMovingPath(track, 4);
    // 90 度を動くのに 0.75 秒かかるので、0.25 秒から動き始める
    expect(pan(path, 0.2)).toBeCloseTo(0);
    expect(pan(path, 0.5)).toBeCloseTo(MOVING_MAX_SPEED * 0.25, -1);
    expect(pan(path, 1)).toBeCloseTo(90);
    for (let sec = 0; sec < 1.5; sec += 0.01) expect(Math.abs(pan(path, sec + 0.01) - pan(path, sec))).toBeLessThanOrEqual(MOVING_MAX_SPEED * 0.01 + 0.5);
  });

  it("シークで戻っても、同じ位置は同じ値になる", () => {
    const path = createMovingPath(track, 4);
    const first = pan(path, 1.4);
    pan(path, 0.2);
    expect(pan(path, 1.4)).toBe(first);
  });

  it("最初に演出が現れた台は、その向きから始める", () => {
    const path = createMovingPath({ at: (sec) => (sec < 1 ? null : { effect: { ...base, pan: 90 }, bars: 0 }) }, 4);
    expect(pan(path, 1.0)).toBeCloseTo(90);
  });

  it("演出がない間は、直前の向きで止まる", () => {
    const path = createMovingPath({ at: (sec) => (sec < 1 ? { effect: { ...base, pan: 40 }, bars: 0 } : null) }, 4);
    const off = path.at(2)[0];
    expect([off.pan, off.intensity]).toEqual([40, 0]);
  });
});

describe("movingLedSheet", () => {
  // 0.5 秒間隔の 8 拍（0〜3.5 秒）を、全部 fixed で塗る
  const beats = Array.from({ length: 8 }, (_, i) => i * 0.5);
  const lane = splitBeats(beats.map(() => ({ ...base, pan: 20, tilt: 40 })));
  const data = { beats, beatsPerBar: 4, lanes: { parLight: [], panelFx: [], starLed: [], movingLed: lane } };
  const sheet = (offsetSec: number, songDurationSec: number) => movingLedSheet(data, { fps: 2, frameCount: 8, offsetSec, songDurationSec });
  const intensities = (offsetSec: number, songDurationSec: number) => sheet(offsetSec, songDurationSec).fixtures[0].frames.map((f) => f[5]);

  it("フレームごとに、向き・色・明るさを台ごとに並べる", () => {
    const { fixtures, frameCount } = sheet(0, 4);
    expect(fixtures).toHaveLength(4);
    expect(fixtures[0].frames).toHaveLength(frameCount);
    expect(fixtures[0].frames[1]).toEqual([20, 40, 255, 100, 0, 1]);
  });

  it("開始オフセットのぶん、曲の位置がずれる。曲の頭より前は消灯", () => {
    // オフセット 1 秒なら、動画の 2 フレーム目（1 秒）が曲の頭
    expect(intensities(1, 4)).toEqual([0, 0, 1, 1, 1, 1, 1, 1]);
  });

  it("曲の尺以降は消灯", () => {
    expect(intensities(0, 2)).toEqual([1, 1, 1, 1, 0, 0, 0, 0]);
  });
});
