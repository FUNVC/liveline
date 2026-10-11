import { describe, expect, it } from "vitest";
import type { Effect } from "@liveline/shared";
import { DEFAULT_OUTPUT_SETTINGS } from "@liveline/shared";

const DEFAULT_FIXTURES = DEFAULT_OUTPUT_SETTINGS.fixtures;
import { composeFrame, DMX_SLOTS } from "./frame";
import { splitBeats } from "./editing";
import { compileTrack } from "./track";

const fixtures = {
  ...DEFAULT_FIXTURES,
  a: { address: 1, delayMs: 0, fadeMs: 0 },
  c: { address: 509, delayMs: 0, fadeMs: 0 },
};

const solid: Effect = { envelope: "hold", select: "all", direction: "right", palette: "single", speed: 1, color: [10, 20, 30], color2: [0, 0, 255], pulseOn: false, pulseSpeed: 4, colorRhythm: 0, brightness: 1 };

describe("composeFrame", () => {
  it("オフなら、演出・単体点灯・同期確認でも全チャンネルを消灯する", () => {
    const track = compileTrack({ beats: [0, 1, 2], beatsPerBar: 4, steps: splitBeats([solid, solid, solid]) });
    for (const scene of [{ kind: "effect", effect: solid }, { kind: "single", id: "a" }, { kind: "sync" }, { kind: "track", track }] as const) {
      expect(composeFrame(fixtures, scene, 1, false).every((v) => v === 0)).toBe(true);
    }
    expect(composeFrame(fixtures, { kind: "effect", effect: solid }, 1, true)[1]).toBe(10);
  });

  it("CH1 は 255、CH2〜4 が色で、CH5 以降は 0 のまま", () => {
    const frame = composeFrame(fixtures, { kind: "effect", effect: solid }, 0);
    expect(frame.length).toBe(DMX_SLOTS);
    expect([...frame.slice(0, 8)]).toEqual([255, 10, 20, 30, 0, 0, 0, 0]);
  });

  it("開始アドレスの上限 509 でも 512 に収まる", () => {
    const frame = composeFrame(fixtures, { kind: "effect", effect: solid }, 0);
    expect([...frame.slice(508, 512)]).toEqual([255, 10, 20, 30]);
  });

  it("アドレス未設定の器具は何も書かない", () => {
    const frame = composeFrame({ ...DEFAULT_FIXTURES, a: { address: 1, delayMs: 0, fadeMs: 0 } }, { kind: "effect", effect: solid }, 0);
    expect(frame.slice(4).every((v) => v === 0)).toBe(true);
  });

  it("1 台だけ点灯では、ほかの器具は消灯のまま", () => {
    const frame = composeFrame(fixtures, { kind: "single", id: "c" }, 0);
    expect([...frame.slice(0, 4)]).toEqual([255, 0, 0, 0]);
    expect([...frame.slice(508, 512)]).toEqual([255, 255, 255, 255]);
  });

  it("遅延のある器具は、その分だけ先の時刻の色になる", () => {
    const flash: Effect = { envelope: "flash", select: "all", direction: "right", palette: "single", speed: 1, color: [255, 0, 0], color2: [0, 0, 255], pulseOn: false, pulseSpeed: 4, colorRhythm: 0, brightness: 1 };
    const delayed = { ...DEFAULT_FIXTURES, a: { address: 1, delayMs: 0, fadeMs: 0 }, b: { address: 5, delayMs: 300, fadeMs: 0 } };
    // t=0.3 は点灯の終わり際。300ms 先の b は消灯の半周期に入っている
    const frame = composeFrame(delayed, { kind: "effect", effect: flash }, 0.3);
    expect(frame[1]).toBe(255);
    expect(frame[5]).toBe(0);
  });

  it("曲の演出データは、器具ごとの遅延の分だけ先の位置を引く", () => {
    const red: Effect = { envelope: "hold", select: "all", direction: "right", palette: "single", speed: 0, color: [255, 0, 0], color2: [0, 0, 255], pulseOn: false, pulseSpeed: 4, colorRhythm: 0, brightness: 1 };
    const track = compileTrack({ beats: [0, 1, 2], beatsPerBar: 4, steps: splitBeats([null, red, null]) });
    const delayed = { ...DEFAULT_FIXTURES, a: { address: 1, delayMs: 0, fadeMs: 0 }, b: { address: 5, delayMs: 500, fadeMs: 0 } };
    // 位置 0.6 は消灯の拍。500ms 先の b は、赤の拍に入っている
    const frame = composeFrame(delayed, { kind: "track", track }, 0.6);
    expect([...frame.slice(0, 4)]).toEqual([255, 0, 0, 0]);
    expect([...frame.slice(4, 8)]).toEqual([255, 255, 0, 0]);
  });

  describe("仮想フェード", () => {
    const flash: Effect = { envelope: "flash", select: "all", direction: "right", palette: "single", speed: 1, color: [200, 0, 0], color2: [0, 0, 255], pulseOn: false, pulseSpeed: 4, colorRhythm: 0, brightness: 1 };
    const withFade = (fadeMs: number) => ({ ...DEFAULT_FIXTURES, a: { address: 1, delayMs: 0, fadeMs } });
    const red = (fadeMs: number, t: number) => composeFrame(withFade(fadeMs), { kind: "effect", effect: flash }, t)[1];

    it("0 ならフェードをかけず、切り替わりは一瞬で変わる", () => {
      expect(red(0, 0.49)).toBe(200);
      expect(red(0, 0.5)).toBe(0);
    });

    it("消灯に切り替わった後、フェードの時間をかけて暗くなる", () => {
      // flash は 0.5 秒で消灯に切り替わる。200ms のフェードなら、0.6 秒はその途中
      const mid = red(200, 0.6);
      expect(mid).toBeGreaterThan(0);
      expect(mid).toBeLessThan(200);
      expect(red(200, 0.75)).toBe(0);
    });

    it("切り替わる前の値は、フェードの時間が過ぎるまで届かない", () => {
      // 点灯の開始（t=1.0）から 100ms 後は、200ms のフェードでは半分ほど
      expect(red(200, 1.1)).toBeGreaterThan(60);
      expect(red(200, 1.1)).toBeLessThan(140);
    });

    it("配線確認と同期確認の場面にはかけない", () => {
      const single = composeFrame(withFade(500), { kind: "single", id: "a" }, 0);
      expect([...single.slice(0, 4)]).toEqual([255, 255, 255, 255]);
    });
  });
});
