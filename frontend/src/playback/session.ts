// 再生の状態機械。時計と音声出力は外から渡すので、仮想時計で動かして試験できる。
// 位置はライブの位置（セットリスト全体の先頭からの秒数）で持ち、音声の基準時計から決める。

import { errorMessage } from "../shared/format";
import { expectedPos, type Anchor } from "./clock";
import { rangeFor, songIndexAt, type Mode, type Plan, type Range } from "./timeline";

export type Status = "standby" | "playing" | "paused" | "ended" | "fatal";

export type SessionState = {
  status: Status;
  mode: Mode | null;
  range: Range | null;
  // 再生中だけ持つ
  anchor: Anchor | null;
  // 再生中以外の位置
  posSec: number;
  // 通しが最後まで進んだ時刻（epoch ms）。映像を黒にして終了画像を出す起点
  endedAtEpochMs: number | null;
  fatalReason: string | null;
};

export type AudioDriver = {
  /** fromSec から endSec まで再生を始め、fromSec が聞こえる時刻を返す。始まる前に stop されたら null */
  start(fromSec: number, endSec: number): Promise<Anchor | null>;
  stop(): void;
};

type Deps = {
  now: () => number;
  audio: AudioDriver;
  onChange: (state: SessionState) => void;
};

const STANDBY: SessionState = {
  status: "standby",
  mode: null,
  range: null,
  anchor: null,
  posSec: 0,
  endedAtEpochMs: null,
  fatalReason: null,
};

// 曲の終わりぴったりにシークすると、次の曲の先頭に入ってしまうので手前で止める
const SEEK_END_MARGIN_SEC = 0.05;


export class Session {
  state: SessionState = STANDBY;
  // 開始・再開・シークは音声の準備で待つので、あとから来た操作が先に終わった操作を無効にできるようにする
  private op = 0;

  constructor(
    private deps: Deps,
    public plan: Plan,
  ) {}

  private set(state: SessionState) {
    this.state = state;
    this.deps.onChange(state);
  }

  position(): number {
    const { anchor, posSec } = this.state;
    // 音声が出始める前（映像のシークを待つ余裕の間）は、開始位置のまま
    return anchor ? Math.max(anchor.posSec, expectedPos(anchor, this.deps.now())) : posSec;
  }

  /** index の曲の先頭から再生する。再生中・一時停止中・終了後のやり直しにも使う */
  async start(mode: Mode, index: number): Promise<void> {
    const range = rangeFor(this.plan, mode, index);
    await this.begin(range.startSec, (anchor) => ({ ...STANDBY, status: "playing", mode, range, anchor }), mode, range);
  }

  /** 一時停止中、または致命的なエラーのあと、同じ位置から再開する */
  async resume(): Promise<void> {
    const { status, mode, range, posSec } = this.state;
    if ((status !== "paused" && status !== "fatal") || !mode || !range) return;
    await this.begin(posSec, (anchor) => ({ ...STANDBY, status: "playing", mode, range, anchor }), mode, range);
  }

  pause(): void {
    if (this.state.status !== "playing") return;
    const posSec = this.position();
    this.op++;
    this.deps.audio.stop();
    this.set({ ...this.state, status: "paused", anchor: null, posSec });
  }

  /** 曲の中で位置を動かす。別の曲へは移れない（曲の先頭からやり直す start を使う） */
  async seek(posSec: number): Promise<void> {
    const { status, mode, range } = this.state;
    if ((status !== "playing" && status !== "paused") || !mode || !range) return;
    const song = this.plan.songs[songIndexAt(this.plan.songs, this.position())];
    const clamped = Math.max(song.startSec, Math.min(song.startSec + song.durationSec - SEEK_END_MARGIN_SEC, posSec));
    if (status === "paused") {
      this.set({ ...this.state, posSec: clamped });
      return;
    }
    await this.begin(clamped, (anchor) => ({ ...this.state, anchor }), mode, range);
  }

  stop(): void {
    this.op++;
    this.deps.audio.stop();
    this.set(STANDBY);
  }

  /** 一定間隔で呼ぶ。範囲の終わりに届いたら再生を終える */
  tick(): void {
    const { status, mode, range, anchor } = this.state;
    if (status !== "playing" || !mode || !range || !anchor || this.position() < range.endSec) return;
    this.op++;
    this.deps.audio.stop();
    // 通しは終了画像を出すので ended。リハーサルは待機に戻る
    if (mode === "rehearsal") {
      this.set(STANDBY);
      return;
    }
    const endedAtEpochMs = anchor.atEpochMs + (range.endSec - anchor.posSec) * 1000;
    this.set({ ...this.state, status: "ended", anchor: null, posSec: range.endSec, endedAtEpochMs });
  }

  /** 再生を続けられないとき。音声・全映像・基準時計を止め、人が再開を指示するまで待つ */
  fail(reason: string): void {
    if (this.state.status !== "playing") return;
    const posSec = this.position();
    this.op++;
    this.deps.audio.stop();
    this.set({ ...this.state, status: "fatal", anchor: null, posSec, fatalReason: reason });
  }

  /** 曲順・素材が変わったら、再生位置の対応が取れないので待機に戻る */
  setPlan(next: Plan): void {
    const same =
      next.songs.length === this.plan.songs.length &&
      next.songs.every((s, i) => {
        const prev = this.plan.songs[i];
        return s.itemId === prev.itemId && s.durationSec === prev.durationSec && s.audioUrl === prev.audioUrl && s.lyricUrl === prev.lyricUrl && s.motionUrl === prev.motionUrl && s.lyricOffsetSec === prev.lyricOffsetSec && s.motionOffsetSec === prev.motionOffsetSec;
      });
    this.plan = next;
    if (!same && this.state.status !== "standby") this.stop();
  }

  private async begin(fromSec: number, playing: (anchor: Anchor) => SessionState, mode: Mode, range: Range): Promise<void> {
    const op = ++this.op;
    const before = this.state;
    const previousPos = this.position();
    this.deps.audio.stop();
    let anchor: Anchor | null;
    try {
      anchor = await this.deps.audio.start(fromSec, range.endSec);
    } catch (e) {
      if (op !== this.op) return;
      // 始める前から待機なら待機のまま。再生していたものは、元の位置で止まって再開を待つ
      if (before.status !== "standby") {
        this.set({ ...before, status: "fatal", anchor: null, posSec: previousPos, fatalReason: errorMessage(e) });
      }
      throw e;
    }
    if (op !== this.op || !anchor) return;
    this.set(playing(anchor));
  }
}
