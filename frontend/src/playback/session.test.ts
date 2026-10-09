import { describe, expect, it } from "vitest";
import type { Anchor } from "./clock";
import { Session, type AudioDriver, type SessionState } from "./session";
import { buildPlan } from "./timeline";

const song = (durationSec: number) => ({ itemId: `i${durationSec}`, songId: "s", name: "n", audioUrl: "a", lyricUrl: "l", motionUrl: "m", motionLit: false, lyricOffsetSec: 0, motionOffsetSec: 0, lightingUrl: "", durationSec });
// 3 曲 100 秒 + 200 秒 + 50 秒（合計 350 秒）
const makePlan = () => buildPlan([song(100), song(200), song(50)]);
const LEAD_MS = 500;

function setup() {
  let nowMs = 1_000_000;
  const changes: SessionState[] = [];
  const calls: string[] = [];
  const control: { failNext: Error | null; pending: { resolve: (a: Anchor | null) => void } | null } = { failNext: null, pending: null };
  const audio: AudioDriver = {
    async start(fromSec) {
      calls.push(`start ${fromSec}`);
      if (control.failNext) {
        const e = control.failNext;
        control.failNext = null;
        throw e;
      }
      if (control.pending) return new Promise((resolve) => (control.pending = { resolve }));
      return { posSec: fromSec, atEpochMs: nowMs + LEAD_MS };
    },
    stop() {
      calls.push("stop");
    },
  };
  const session = new Session({ now: () => nowMs, audio, onChange: (s) => changes.push(s) }, makePlan());
  return {
    session,
    calls,
    changes,
    control,
    advance: (sec: number) => {
      nowMs += sec * 1000;
      session.tick();
    },
  };
}

describe("通し再生", () => {
  it("音声が出始める前は開始位置のまま、その後は時間とともに進む", async () => {
    const { session, advance } = setup();
    await session.start("live", 0);
    expect(session.state.status).toBe("playing");
    advance(0.1);
    expect(session.position()).toBe(0);
    advance(10);
    expect(session.position()).toBeCloseTo(9.6);
  });

  it("最後の曲の終わりで ended になり、終了の時刻は音声が終わる時刻に合わせる", async () => {
    const { session, advance, calls } = setup();
    await session.start("live", 0);
    advance(349);
    expect(session.state.status).toBe("playing");
    advance(60);
    expect(session.state).toMatchObject({ status: "ended", posSec: 350, endedAtEpochMs: 1_000_000 + LEAD_MS + 350_000 });
    expect(calls.at(-1)).toBe("stop");
  });

  it("指定した曲から始めると、その曲以降を順に再生して終わる", async () => {
    const { session, advance } = setup();
    await session.start("live", 1);
    expect(session.state.range).toEqual({ startSec: 100, endSec: 350, firstIndex: 1 });
    advance(0.5 + 250);
    expect(session.state.status).toBe("ended");
  });

  it("曲の境目で止まらず、自動で次の曲に入る", async () => {
    const { session, advance } = setup();
    await session.start("live", 0);
    advance(100.5);
    expect(session.state.status).toBe("playing");
    expect(session.position()).toBeCloseTo(100);
  });
});

describe("リハーサル", () => {
  it("指定した曲だけを再生し、終わると待機に戻る", async () => {
    const { session, advance } = setup();
    await session.start("rehearsal", 1);
    expect(session.state.range).toEqual({ startSec: 100, endSec: 300, firstIndex: 1 });
    advance(0.5 + 199);
    expect(session.state.status).toBe("playing");
    advance(2);
    expect(session.state.status).toBe("standby");
  });
});

describe("一時停止と再開", () => {
  it("一時停止の位置から再開する", async () => {
    const { session, advance, calls } = setup();
    await session.start("live", 0);
    advance(20.5);
    session.pause();
    expect(session.state).toMatchObject({ status: "paused", posSec: 20, anchor: null });
    expect(calls.at(-1)).toBe("stop");
    advance(30);
    expect(session.position()).toBe(20);
    await session.resume();
    expect(calls.at(-1)).toBe("start 20");
    expect(session.state.status).toBe("playing");
  });

  it("再生中以外では一時停止も再開も何もしない", async () => {
    const { session, changes } = setup();
    session.pause();
    await session.resume();
    expect(changes).toEqual([]);
  });
});

describe("シーク", () => {
  it("再生中は、移動先から音声を始め直す", async () => {
    const { session, advance, calls } = setup();
    await session.start("live", 1);
    advance(10);
    await session.seek(150, 1);
    expect(calls.at(-1)).toBe("start 150");
    expect(session.state.status).toBe("playing");
    expect(session.state.range?.firstIndex).toBe(1);
  });

  it("一時停止中は位置だけ動かす", async () => {
    const { session, calls } = setup();
    await session.start("live", 0);
    session.pause();
    calls.length = 0;
    await session.seek(40, 0);
    expect(session.state).toMatchObject({ status: "paused", posSec: 40 });
    expect(calls).toEqual([]);
  });

  it("指定した曲がいまの曲でなければ何もしない", async () => {
    const { session, advance, calls } = setup();
    await session.start("live", 0);
    // 確認を待つ間に、曲 0 から曲 1 へ進んだ
    advance(100.5 + 1);
    calls.length = 0;
    await session.seek(99, 0);
    expect(calls).toEqual([]);
    expect(session.position()).toBeCloseTo(101);
  });

  it("別の曲へは移れず、いまの曲の中に収める", async () => {
    const { session } = setup();
    await session.start("live", 1);
    session.pause();
    await session.seek(5, 1);
    expect(session.state.posSec).toBe(100);
    await session.seek(999, 1);
    expect(session.state.posSec).toBeLessThan(300);
    expect(session.state.posSec).toBeGreaterThan(299.9);
  });
});

describe("致命的なエラー", () => {
  it("再生を止めて位置を残し、原因が消えても自動では再開しない", async () => {
    const { session, advance } = setup();
    await session.start("live", 0);
    advance(10.5);
    session.fail("音源を再生できません");
    expect(session.state).toMatchObject({ status: "fatal", posSec: 10, fatalReason: "音源を再生できません" });
    advance(60);
    expect(session.position()).toBe(10);
    expect(session.state.status).toBe("fatal");
  });

  it("再開を指示して、まだ再生できなければ致命的なエラーのまま", async () => {
    const { session, control } = setup();
    await session.start("live", 0);
    session.fail("停止");
    control.failNext = new Error("まだ使えない");
    await expect(session.resume()).rejects.toThrow("まだ使えない");
    expect(session.state).toMatchObject({ status: "fatal", fatalReason: "まだ使えない" });
    await session.resume();
    expect(session.state.status).toBe("playing");
  });

  it("再生していないときのエラーでは何もしない", () => {
    const { session, changes } = setup();
    session.fail("x");
    expect(changes).toEqual([]);
  });

  it("待機から始めた再生が失敗したら、待機のまま", async () => {
    const { session, control } = setup();
    control.failNext = new Error("読み込めない");
    await expect(session.start("live", 0)).rejects.toThrow("読み込めない");
    expect(session.state.status).toBe("standby");
  });
});

describe("操作の重なり", () => {
  it("音声の準備中に停止すると、あとから準備が終わっても再生にならない", async () => {
    const { session, control } = setup();
    control.pending = { resolve: () => {} };
    const starting = session.start("live", 0);
    session.stop();
    // 準備が終わっても無視される
    control.pending.resolve({ posSec: 0, atEpochMs: 0 });
    await starting;
    expect(session.state.status).toBe("standby");
  });
});

describe("曲順・素材の変更", () => {
  it("待機中でなく、曲順・素材が変わったら待機に戻る", async () => {
    const { session } = setup();
    await session.start("live", 0);
    session.pause();
    expect(session.setPlan(makePlan())).toBe(false);
    expect(session.state.status).toBe("paused");
    expect(session.setPlan(buildPlan([song(50), song(100)]))).toBe(true);
    expect(session.state.status).toBe("standby");
    // 待機中は変わっても止めたことにならない
    expect(session.setPlan(makePlan())).toBe(false);
  });

  it("照明のバージョンやモーションの照明入りが変わっても待機に戻る", async () => {
    for (const patch of [{ lightingUrl: "x" }, { motionLit: true }]) {
      const { session } = setup();
      await session.start("live", 0);
      session.pause();
      session.setPlan(buildPlan([{ ...song(100), ...patch }, song(200), song(50)]));
      expect(session.state.status).toBe("standby");
    }
  });

  it("曲名だけが変わったときは続ける", async () => {
    const { session } = setup();
    await session.start("live", 0);
    session.pause();
    session.setPlan(buildPlan([{ ...song(100), name: "改名" }, song(200), song(50)]));
    expect(session.state.status).toBe("paused");
  });
});
