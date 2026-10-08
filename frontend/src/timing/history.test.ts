import { describe, expect, it } from "vitest";
import { emptyHistory, record, undo } from "./history";

describe("record の group", () => {
  it("同じ group が続く間は、最初の変更の直前の状態だけを積む", () => {
    let h = emptyHistory<string>();
    h = record(h, "a", "line-0");
    h = record(h, "ab", "line-0");
    h = record(h, "abc", "line-0");
    expect(h.past).toEqual(["a"]);
  });

  it("別の group や group なしの変更が入ると、まとまりが切れる", () => {
    let h = emptyHistory<string>();
    h = record(h, "a", "line-0");
    h = record(h, "b", "line-1");
    h = record(h, "c");
    h = record(h, "d", "line-1");
    expect(h.past).toEqual(["a", "b", "c", "d"]);
  });

  it("取り消したあとの同じ group の変更は、新しい変更として積む", () => {
    let h = emptyHistory<string>();
    h = record(h, "a", "line-0");
    h = undo(h, "ab")!.history;
    h = record(h, "a", "line-0");
    expect(h).toMatchObject({ past: ["a"], future: [] });
  });
});
