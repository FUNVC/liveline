import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyLightingData } from "./editing";
import { loadedLighting, loadLighting } from "./load";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("loadLighting", () => {
  it("失敗したものは残さず、次に呼んだときに読み込み直す。読み込めたものは使い回す", async () => {
    const data = emptyLightingData("", [0, 1, 2], null);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(data)));
    vi.stubGlobal("fetch", fetchMock);

    await expect(loadLighting("/a")).rejects.toThrow("503");
    expect(loadedLighting("/a")).toBeUndefined();

    const loaded = await loadLighting("/a");
    expect(loaded.data).toEqual(data);
    expect(loadedLighting("/a")).toBe(loaded);
    expect(await loadLighting("/a")).toBe(loaded);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
