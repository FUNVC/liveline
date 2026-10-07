import { describe, expect, it } from "vitest";
import { BOUNCE_MS, DROP_MS, enterPose, exitPose, FLICKER_MS, FLY_MS, hitStrength, latest, SLAM_MS, sparks, SPARK_MS } from "./motion";

describe("enterPose", () => {
  it("fly は動き始めるまで見えず、歌い始めに元の位置へ着地する", () => {
    expect(enterPose("fly", 1000 - FLY_MS, 1000, 7, 50).alpha).toBe(0);
    const mid = enterPose("fly", 1000 - FLY_MS / 2, 1000, 7, 50);
    expect(mid.alpha).toBeGreaterThan(0);
    expect(Math.hypot(mid.x, mid.y)).toBeGreaterThan(0);
    const landed = enterPose("fly", 1000, 1000, 7, 50);
    expect(landed).toMatchObject({ alpha: 1, scale: 1 });
    expect(landed.rotation).toBeCloseTo(0);
    expect(landed.x).toBeCloseTo(0);
    expect(landed.y).toBeCloseTo(0);
  });

  it("slam は歌い始めに等倍で着地する", () => {
    expect(enterPose("slam", 1000 - SLAM_MS, 1000, 7, 50).alpha).toBe(0);
    expect(enterPose("slam", 1000, 1000, 7, 50)).toMatchObject({ alpha: 1, scale: 1 });
  });

  it("flicker は歌う前も薄く見えていて、点滅が終わると点いたままになる", () => {
    const before = enterPose("flicker", 900, 1000, 7, 50).alpha;
    expect(before).toBeGreaterThan(0);
    expect(before).toBeLessThan(1);
    expect(enterPose("flicker", 1000 + FLICKER_MS, 1000, 7, 50).alpha).toBe(1);
  });

  it("drop は上から落ちてきて歌い始めに着地し、弾み終わると元の位置で止まる", () => {
    expect(enterPose("drop", 1000 - DROP_MS - 1, 1000, 7, 50).alpha).toBe(0);
    expect(enterPose("drop", 1000 - DROP_MS / 2, 1000, 7, 50).y).toBeLessThan(0);
    expect(enterPose("drop", 1000, 1000, 7, 50).y).toBeCloseTo(0);
    expect(enterPose("drop", 1000 + BOUNCE_MS / 4, 1000, 7, 50).y).toBeLessThan(0);
    expect(enterPose("drop", 1000 + BOUNCE_MS, 1000, 7, 50)).toMatchObject({ alpha: 1, x: 0, y: 0 });
  });

  it("同じ時刻と seed なら同じ姿勢になる（書き出しを区間ごとに描き直しても絵がつながる）", () => {
    expect(enterPose("fly", 800, 1000, 3, 50)).toEqual(enterPose("fly", 800, 1000, 3, 50));
  });
});

describe("sparks", () => {
  it("歌い始めから SPARK_MS の間だけ出る", () => {
    expect(sparks(999, 1000, 1, 5, 50)).toEqual([]);
    expect(sparks(1000, 1000, 1, 5, 50)).toHaveLength(5);
    expect(sparks(1000 + SPARK_MS, 1000, 1, 5, 50)).toEqual([]);
  });
});

describe("latest / hitStrength", () => {
  const times = [100, 200, 300];
  it("tMs 以下で一番遅い時刻を返す。境界の時刻は含む", () => {
    expect(latest(times, 50)).toBeNull();
    expect(latest(times, 200)).toBe(200);
    expect(latest(times, 299)).toBe(200);
    expect(latest(times, 1000)).toBe(300);
  });
  it("直近の時刻で 1、そこから減っていき、一度も来ていなければ 0", () => {
    expect(hitStrength(times, 50, 100)).toBe(0);
    expect(hitStrength(times, 200, 100)).toBe(1);
    expect(hitStrength(times, 250, 100)).toBeCloseTo(Math.exp(-0.5));
  });
});

describe("exitPose", () => {
  it("fall は退場が終わるころには全部の文字が下へ落ちている", () => {
    for (let seed = 0; seed < 20; seed++) {
      expect(exitPose("fall", 0, seed, 50).y).toBe(0);
      expect(exitPose("fall", 1, seed, 50).y).toBeGreaterThan(50 * 4);
    }
  });
  it("文字ごとに動かない退場では、ずれない", () => {
    expect(exitPose("fade", 0.5, 1, 50)).toEqual({ x: 0, y: 0, rotation: 0 });
  });
});
