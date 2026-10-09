import { describe, expect, it } from "vitest";
import { FRAME_SEC, isTypingTarget, NUDGE_SEC, RATE_KEYS, RATES, seekTarget, transportAction } from "./shortcuts";

const press = (key: string, modifiers: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) =>
  transportAction({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...modifiers });

describe("transportAction", () => {
  it("j・k・l・; が 5 秒戻し・2 秒戻し・2 秒進め・5 秒進めになる", () => {
    expect(["j", "k", "l", ";"].map((k) => press(k))).toEqual([
      { type: "seek", sec: -5 },
      { type: "seek", sec: -2 },
      { type: "seek", sec: 2 },
      { type: "seek", sec: 5 },
    ]);
  });

  it("1〜4 が再生速度になる", () => {
    expect(RATE_KEYS).toHaveLength(RATES.length);
    expect(RATE_KEYS.map((k) => press(k))).toEqual(RATES.map((rate) => ({ type: "rate", rate })));
  });

  it("←/→ は 0.1 秒、Shift を押しながらで 1 コマ動かす", () => {
    expect(press("ArrowLeft")).toEqual({ type: "seek", sec: -NUDGE_SEC });
    expect(press("ArrowRight")).toEqual({ type: "seek", sec: NUDGE_SEC });
    expect(press("ArrowRight", { shiftKey: true })).toEqual({ type: "seek", sec: FRAME_SEC });
    expect(press("ArrowLeft", { metaKey: true })).toBeNull();
  });

  it("割り当てのないキーと、修飾キーつきは何もしない", () => {
    expect(press("a")).toBeNull();
    expect(press("1", { metaKey: true })).toBeNull();
    expect(press("j", { ctrlKey: true })).toBeNull();
  });
});

describe("seekTarget", () => {
  it("曲の範囲に収める", () => {
    expect(seekTarget(3, -5, 100)).toBe(0);
    expect(seekTarget(98, 5, 100)).toBe(100);
    expect(seekTarget(10, 2, 100)).toBe(12);
  });
});

describe("isTypingTarget", () => {
  const press = (key: string, tagName: string, { role = null as string | null, isContentEditable = false, type = null as string | null } = {}) => ({
    key,
    target: { tagName, isContentEditable, getAttribute: (name: string) => (name === "role" ? role : name === "type" ? type : null) } as unknown as EventTarget,
  });

  it("入力欄・編集できる要素では、どのキーも画面のキー操作にしない", () => {
    expect(["INPUT", "TEXTAREA"].map((tag) => isTypingTarget(press(" ", tag, { type: "text" })))).toEqual([true, true]);
    expect(isTypingTarget(press("z", "DIV", { isContentEditable: true }))).toBe(true);
  });

  it("選択ボタンと選択欄では、Space だけを画面のキー操作にする（矢印キーなどは部品が受ける）", () => {
    expect(isTypingTarget(press(" ", "INPUT", { type: "radio" }))).toBe(false);
    expect(isTypingTarget(press(" ", "INPUT", { type: "checkbox" }))).toBe(false);
    expect(isTypingTarget(press(" ", "SELECT"))).toBe(false);
    expect(isTypingTarget(press("ArrowRight", "INPUT", { type: "radio" }))).toBe(true);
    expect(isTypingTarget(press("ArrowDown", "SELECT"))).toBe(true);
  });

  it("スライダーでは、値を動かすキーだけを画面のキー操作にしない", () => {
    expect(isTypingTarget(press("ArrowRight", "DIV", { role: "slider" }))).toBe(true);
    expect(isTypingTarget(press(" ", "DIV", { role: "slider" }))).toBe(false);
    expect(isTypingTarget(press("z", "DIV", { role: "slider" }))).toBe(false);
  });

  it("ボタンや本文にフォーカスがあるときは効かせる", () => {
    expect(isTypingTarget(press("ArrowRight", "BUTTON"))).toBe(false);
    expect(isTypingTarget(press("ArrowRight", "BODY"))).toBe(false);
  });
});
