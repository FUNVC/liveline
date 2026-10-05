import { describe, expect, it } from "vitest";
import { DEFAULT_FIXTURES } from "../lighting/fixtures";
import { DEFAULT_OUTPUT_SETTINGS, parseOutputSettings } from "./outputSettings";

describe("parseOutputSettings", () => {
  it("保存がなければ、割り当てなし・補正 0 ミリ秒", () => {
    expect(parseOutputSettings(null)).toEqual(DEFAULT_OUTPUT_SETTINGS);
  });

  it("壊れた保存は既定に戻す", () => {
    expect(parseOutputSettings("{")).toEqual(DEFAULT_OUTPUT_SETTINGS);
    expect(parseOutputSettings('{"offsetsMs":{"lyricA":"x","motion":null}}')).toEqual(DEFAULT_OUTPUT_SETTINGS);
  });

  it("保存した値を読み戻す", () => {
    const saved = {
      displayIds: { lyricA: "1", lyricB: null, motion: "3" },
      audioDeviceId: "dev",
      offsetsMs: { lyricA: -40, lyricB: 12.5, motion: 0 },
      fixtures: { ...DEFAULT_FIXTURES, a: { address: 1, delayMs: 30 }, h: { address: 50, delayMs: 12.5 } },
    };
    expect(parseOutputSettings(JSON.stringify(saved))).toEqual(saved);
  });
});
