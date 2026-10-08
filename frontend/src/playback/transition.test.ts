import { DEFAULT_LIVE_SETTINGS, type LiveSettings } from "@liveline/shared";
import { describe, expect, it } from "vitest";
import { buildPlan, rangeFor } from "./timeline";
import { visualAt, type Visual } from "./transition";

const song = (durationSec: number) => ({ itemId: "i", songId: "s", name: "n", audioUrl: "", lyricUrl: "", motionUrl: "", motionLit: false, lyricOffsetSec: 0, motionOffsetSec: 0, lightingUrl: "", durationSec });
const plan = buildPlan([song(100), song(100), song(100)]);
const live = rangeFor(plan, "live", 0);
const transition = (patch: Partial<LiveSettings["transition"]>): LiveSettings["transition"] => ({
  ...DEFAULT_LIVE_SETTINGS.transition,
  ...patch,
});
const at = (t: LiveSettings["transition"], pos: number, range = live) => visualAt(plan.songs, range, t, pos) as Extract<Visual, { kind: "song" }>;

describe("フェードアウト／フェードイン", () => {
  const t = transition({ mode: "fadeOutIn", fadeOutSec: 2, fadeInSec: 1 });

  it("前曲の末尾で暗くし、次曲の冒頭で明るくする", () => {
    expect(at(t, 50).opacity).toBe(1);
    expect(at(t, 99).opacity).toBeCloseTo(0.5);
    expect(at(t, 100).opacity).toBe(0);
    expect(at(t, 100.5).opacity).toBeCloseTo(0.5);
    expect(at(t, 101).opacity).toBe(1);
  });

  it("開始曲の冒頭と最終曲の末尾は暗くしない", () => {
    expect(at(t, 0).opacity).toBe(1);
    expect(at(t, 299.5).opacity).toBe(1);
  });

  it("リハーサルの曲は末尾でも暗くならない", () => {
    expect(at(t, 99.5, rangeFor(plan, "rehearsal", 0)).opacity).toBe(1);
  });

  it("指定曲から始めた通しでも、その曲の冒頭は暗くしない", () => {
    expect(at(t, 100, rangeFor(plan, "live", 1)).opacity).toBe(1);
    expect(at(t, 200.5, rangeFor(plan, "live", 1)).opacity).toBeCloseTo(0.5);
  });

  it("時間が 0 なら暗くしない", () => {
    expect(at(transition({ mode: "fadeOutIn", fadeOutSec: 0, fadeInSec: 0 }), 100).opacity).toBe(1);
  });
});

describe("クロスフェード", () => {
  const t = transition({ mode: "crossfade", fadeInSec: 2 });

  it("次曲の冒頭で前曲の最終フレームが薄れていく。前曲の末尾は暗くしない", () => {
    expect(at(t, 99.9)).toMatchObject({ opacity: 1, crossfade: 0 });
    expect(at(t, 100)).toMatchObject({ opacity: 1, crossfade: 1 });
    expect(at(t, 101).crossfade).toBeCloseTo(0.5);
    expect(at(t, 102).crossfade).toBe(0);
  });

  it("開始曲の冒頭では重ねない", () => {
    expect(at(t, 0).crossfade).toBe(0);
  });
});

describe("即時切り替え", () => {
  it("境目でも明るさを変えない", () => {
    const t = transition({ mode: "cut" });
    expect(at(t, 99.9)).toMatchObject({ index: 0, opacity: 1, crossfade: 0 });
    expect(at(t, 100)).toMatchObject({ index: 1, localSec: 0, opacity: 1, crossfade: 0 });
  });
});

describe("範囲の端", () => {
  const t = transition({ mode: "cut" });

  it("範囲の終わり以降は終了", () => {
    expect(visualAt(plan.songs, live, t, 300)).toEqual({ kind: "ended" });
  });

  it("補正で範囲の開始より前になる位置は、開始曲の先頭にそろえる", () => {
    const range = rangeFor(plan, "live", 1);
    expect(at(t, 99.9, range)).toMatchObject({ index: 1, localSec: 0 });
  });
});
