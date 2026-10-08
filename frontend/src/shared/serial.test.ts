import { describe, expect, it } from "vitest";
import { serial } from "./serial";

describe("serial", () => {
  it("前の送信が終わってから次を送る", async () => {
    const inOrder = serial();
    const log: string[] = [];
    let finishFirst = () => {};
    const first = inOrder(
      () =>
        new Promise<void>((resolve) => {
          log.push("first start");
          finishFirst = () => {
            log.push("first end");
            resolve();
          };
        }),
    );
    const second = inOrder(async () => {
      log.push("second start");
    });
    await Promise.resolve();
    expect(log).toEqual(["first start"]);
    finishFirst();
    await Promise.all([first, second]);
    expect(log).toEqual(["first start", "first end", "second start"]);
  });

  it("失敗した送信は呼び出し元に返し、続く送信は送る", async () => {
    const inOrder = serial();
    const failed = inOrder(() => Promise.reject(new Error("x")));
    const next = inOrder(async () => "ok");
    await expect(failed).rejects.toThrow("x");
    await expect(next).resolves.toBe("ok");
  });
});
