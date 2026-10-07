import type { MovingEffect } from "@liveline/shared";
import { describe, expect, it } from "vitest";
import { beamDirection, movingAt } from "./moving";

const base: MovingEffect = {
  pattern: "solid",
  direction: "right",
  palette: "single",
  speed: 1,
  color: [255, 100, 0],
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
