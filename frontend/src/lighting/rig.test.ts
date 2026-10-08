import { describe, expect, it, vi } from "vitest";
import { GROUP_SIZE, PANEL_SLOTS, RIG } from "./rig";

describe("RIG", () => {
  it("スターLED は、左の画面の左端から右の画面の右端へ並ぶ", () => {
    const xs = RIG.starLed.fixtures.map((s) => (s.screen === "lyricA" ? 0 : 1920) + s.x);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    expect(RIG.starLed.fixtures.slice(0, 5).every((s) => s.screen === "lyricA")).toBe(true);
  });

  it("スターLED の位置は毎回同じ", async () => {
    const first = JSON.stringify(RIG.starLed.fixtures);
    vi.resetModules();
    const second = await import("./rig");
    expect(JSON.stringify(second.RIG.starLed.fixtures)).toBe(first);
  });

  it("パネルFX は上下の列で同じ slot を持ち、slot は左の画面の左端から右の画面の右端へ増える", () => {
    const { fixtures } = RIG.panelFx;
    expect(fixtures).toHaveLength(16);
    expect(GROUP_SIZE.panelFx).toBe(PANEL_SLOTS);
    for (let slot = 0; slot < PANEL_SLOTS; slot++) {
      const same = fixtures.filter((f) => f.slot === slot);
      expect(same).toHaveLength(2);
      expect(same[0].screen).toBe(same[1].screen);
      expect(same[0].x).toBe(same[1].x);
    }
    const top = fixtures.filter((f) => f.y < 270).sort((a, b) => a.slot - b.slot);
    expect(top.map((f) => (f.screen === "lyricA" ? 0 : 1920) + f.x)).toEqual(top.map((f) => (f.screen === "lyricA" ? 0 : 1920) + f.x).sort((a, b) => a - b));
  });
});
