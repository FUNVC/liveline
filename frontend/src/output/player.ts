// 映像出力ウィンドウの再生。操作画面から届く最新の OutputState だけで、映像・画像・フェードを決める。
// 音声の基準時計から決めた期待位置に映像を合わせる（ずれが大きければシークし直し、小さければ再生速度で追従する）。
// 次の曲は、もう一方の <video> に先読みしておき、曲の境目で切り替える。

import { correct, DriftStats, expectedPos } from "../playback/clock";
import { CHANNEL_NAME, mediaKindOf, nowEpochMs, type Message, type OutputState, type Role } from "../playback/protocol";
import { OUTPUT_ROLES, type OutputRole } from "@liveline/shared";
import { loadedLighting, loadLighting } from "../lighting/load";
import type { LyricScreen } from "../lighting/rig";
import { screenLightsAt } from "../lighting/stage";
import { errorMessage } from "../shared/format";
import { drawLyricScreen, drawMotionScreen, SCREEN_HEIGHT, SCREEN_WIDTH, type VideoFrame } from "../stage/draw";
import { isFlashing } from "../playback/syncTest";
import { videoFrame, videoPosition } from "../playback/videoRange";
import { visualAt } from "../playback/transition";

// 先読みした映像が期待位置のこれ以内なら、シークせずそのまま再生する
const SKIP_SEEK_SEC = 0.1;
// seeked が来ないシークで追従が止まったままにならないよう、待つ時間に上限を置く
const SEEK_TIMEOUT_MS = 2000;
// 開始・シーク直後は追従している途中なので、ずれの集計に入れない
const SETTLE_MS = 2000;
const DRIFT_REPORT_MS = 1000;

class Slot {
  index = -1;
  url = "";
  seeking = false;
  // 連続したコールバックの mediaTime の差のうち最小のものを、映像のフレーム間隔とする
  frameDurSec = 1 / 30;
  lastMediaTime: number | null = null;
  errorReported = false;

  constructor(readonly video: HTMLVideoElement) {}

  load(index: number, url: string) {
    if (this.index === index && this.url === url) return;
    this.index = index;
    this.url = url;
    this.errorReported = false;
    this.lastMediaTime = null;
    if (url) this.video.src = url;
    else this.video.removeAttribute("src");
  }

  reload() {
    this.errorReported = false;
    this.lastMediaTime = null;
    this.video.src = this.url;
  }
}

const el = <T extends HTMLElement>(root: HTMLElement, selector: string) => root.querySelector(selector) as T;

export class OutputPlayer {
  private channel = new BroadcastChannel(CHANNEL_NAME);
  private slots: [Slot, Slot];
  private active: Slot | null = null;
  private state: OutputState | null = null;
  private hold: HTMLCanvasElement;
  // リリックの出力（lyricA / lyricB）は、<video> を見せず、この canvas に帯・明るさ・照明を合成して見せる
  private screen: HTMLCanvasElement;
  private screenCtx: CanvasRenderingContext2D;
  // 読み込み中の照明の演出データの URL と、失敗を報告済みの URL（再試行までは同じ失敗を報告し直さない）
  private loadingLighting = new Set<string>();
  private lightingReported = new Set<string>();
  private cover: HTMLElement;
  private still: HTMLImageElement;
  private flash: HTMLElement;
  // クロスフェードで、前曲の最終フレームを重ねている間だけ true
  private holdVisible = false;
  // 最後のシークにかかった時間。次のシークでは、終わる頃の位置へ飛ぶ
  private seekLatencySec = 0.2;
  // 新しい操作が来たら、前の操作の続きを止めるための番号
  private token = 0;
  private drift = new DriftStats();
  private seekCount = 0;
  private settleUntil = 0;

  constructor(
    root: HTMLElement,
    private role: Role,
  ) {
    const videos = [...root.querySelectorAll("video")] as HTMLVideoElement[];
    this.slots = [new Slot(videos[0]), new Slot(videos[1])];
    this.hold = el(root, "#hold");
    this.screen = el(root, "#screen");
    this.screenCtx = this.screen.getContext("2d")!;
    this.cover = el(root, "#cover");
    this.still = el(root, "#still");
    this.flash = el(root, "#flash");

    for (const slot of this.slots) {
      slot.video.muted = true;
      slot.video.addEventListener("error", () => this.reportError(slot));
      const onFrame = (_now: number, meta: VideoFrameCallbackMetadata) => {
        slot.video.requestVideoFrameCallback(onFrame);
        this.onFrame(slot, meta);
      };
      slot.video.requestVideoFrameCallback(onFrame);
    }

    this.channel.onmessage = (e: MessageEvent<Message>) => {
      const msg = e.data;
      if (msg.type === "state") this.onState(msg);
      else if (msg.type === "retry" && msg.role === this.role) this.retry();
      else if (msg.type === "resetDrift") {
        this.drift = new DriftStats();
        this.seekCount = 0;
      }
    };
    // プレビューは補正しないので測らない
    if ((OUTPUT_ROLES as readonly Role[]).includes(role)) setInterval(() => this.reportDrift(role as OutputRole), DRIFT_REPORT_MS);
    this.channel.postMessage({ type: "hello", role } satisfies Message);
    requestAnimationFrame(this.render);
  }

  private get kind() {
    return mediaKindOf(this.role);
  }

  // プレビューは補正しない
  private offsetSec(s: OutputState): number {
    return (this.role in s.offsetsMs ? s.offsetsMs[this.role as OutputRole] : 0) / 1000;
  }

  // この出力が見せるライブの位置。補正を足す。再生中は、音声が鳴り出す前（開始の余裕の間）なら開始位置より手前になる
  private posAt(s: OutputState, epochMs: number): number {
    const base = s.phase === "playing" && s.anchor ? expectedPos(s.anchor, epochMs) : s.posSec;
    return base + this.offsetSec(s);
  }

  // リリックの出力ウィンドウだけ canvas で合成する。操作画面のプレビューは、横長の映像を照明なしでそのまま出す
  private get composited(): boolean {
    return this.role === "lyricA" || this.role === "lyricB";
  }

  private urlOf(s: OutputState, index: number): string {
    return this.kind === "lyric" ? s.songs[index].lyricUrl : s.songs[index].motionUrl;
  }

  private offsetOf(s: OutputState, index: number): number {
    const song = s.songs[index];
    return this.kind === "lyric" ? song.lyricOffsetSec : song.motionOffsetSec;
  }

  // 曲の先頭からの位置。曲の範囲に収める
  private songLocalAt(s: OutputState, epochMs: number, index: number): number {
    const song = s.songs[index];
    return Math.max(0, Math.min(song.durationSec, this.posAt(s, epochMs) - song.startSec));
  }

  // slot の動画で見せるべき位置。曲の位置にオフセットを足したもので、動画の範囲外なら負や尺以上になる
  private localAt(s: OutputState, epochMs: number, slot: Slot): number {
    return this.songLocalAt(s, epochMs, slot.index) + this.offsetOf(s, slot.index);
  }

  // シークする位置。動画の頭より前は 0 秒目
  private seekPosAt(s: OutputState, epochMs: number, slot: Slot): number {
    return Math.max(0, this.localAt(s, epochMs, slot));
  }

  // 動画の範囲外（動画の頭より前、または終わり以降）。このときは映像を出さず、動画も合わせない
  private outside(s: OutputState, epochMs: number, slot: Slot): boolean {
    return videoPosition(this.songLocalAt(s, epochMs, slot.index), this.offsetOf(s, slot.index), slot.video.duration) === null;
  }

  private reportError(slot: Slot) {
    if (slot.errorReported || !slot.url) return;
    slot.errorReported = true;
    const { error } = slot.video;
    this.channel.postMessage({
      type: "error",
      role: this.role,
      songIndex: slot.index,
      asset: this.kind,
      reason: error?.message || `読み込めません（コード ${error?.code}）`,
    } satisfies Message);
  }

  private reportDrift(role: OutputRole) {
    const quality = this.slots.map((slot) => slot.video.getVideoPlaybackQuality());
    this.channel.postMessage({
      type: "drift",
      role,
      frameDurMs: (this.active?.frameDurSec ?? 0) * 1000,
      count: this.drift.count,
      maxAbsMs: this.drift.maxAbsMs,
      p95AbsMs: this.drift.percentileMs(0.95),
      overFrameCount: this.drift.overFrameCount,
      seekCount: this.seekCount,
      droppedFrames: quality.reduce((sum, q) => sum + q.droppedVideoFrames, 0),
      totalFrames: quality.reduce((sum, q) => sum + q.totalVideoFrames, 0),
    } satisfies Message);
  }

  private retry() {
    this.lightingReported.clear();
    for (const slot of this.slots) if (slot.url) slot.reload();
    if (this.state) this.onState(this.state, true);
  }

  // 曲の照明を読み込んでおく。読み込めなければ操作画面に報告し、その曲の照明は消灯する
  private loadTracks(s: OutputState) {
    s.songs.forEach(({ lightingUrl: url }, songIndex) => {
      if (!url || loadedLighting(url) || this.loadingLighting.has(url)) return;
      this.loadingLighting.add(url);
      loadLighting(url)
        .catch((e) => {
          if (this.lightingReported.has(url)) return;
          this.lightingReported.add(url);
          this.channel.postMessage({ type: "error", role: this.role, songIndex, asset: "lighting", reason: errorMessage(e) } satisfies Message);
        })
        .finally(() => this.loadingLighting.delete(url));
    });
  }

  // 動画の動かし方を決める項目。ほかの出力の補正や明るさなど、これ以外だけが変わったときは、動画を止めて合わせ直さない
  private transportKey(s: OutputState): string {
    const songs = s.songs.map((song, i) => [song.startSec, this.urlOf(s, i), this.offsetOf(s, i)]);
    return JSON.stringify([s.phase, s.anchor, s.posSec, s.range, s.syncTest, this.offsetSec(s), songs]);
  }

  // force は、再試行で読み込み直したとき。状態が同じでも合わせ直す
  private onState(s: OutputState, force = false) {
    const same = this.state !== null && this.transportKey(this.state) === this.transportKey(s);
    this.state = s;
    if (this.composited) this.loadTracks(s);
    if (same && !force) return;
    this.token++;
    if (s.syncTest || (s.phase !== "playing" && s.phase !== "paused") || !s.range) {
      for (const slot of this.slots) slot.video.pause();
      return;
    }
    const v = visualAt(s.songs, s.range, s.transition, this.posAt(s, nowEpochMs()));
    if (v.kind === "song") this.activate(v.index, false);
  }

  // index の曲の動画を前に出して、状態に合わせて再生・静止する。natural は、再生中に曲の境目を越えたとき
  private activate(index: number, natural: boolean) {
    const s = this.state!;
    const url = this.urlOf(s, index);
    const slot = this.slots.find((sl) => sl.index === index && sl.url === url) ?? this.slots.find((sl) => sl !== this.active)!;
    const changed = slot !== this.active;
    const crossfade = natural && changed && s.transition.mode === "crossfade";
    if (crossfade) this.captureHold();
    this.active?.video.pause();
    this.active = slot;
    slot.load(index, url);
    if (changed) this.holdVisible = crossfade;
    void this.transport(slot);
  }

  // 前曲の最終フレームを控える。次曲の映像に溶け込ませるため
  private captureHold() {
    const video = this.active?.video;
    if (!video || video.videoWidth === 0) return;
    if (this.composited) {
      // 画面と同じ帯・明るさで切り出して控える（照明は含めない。次曲の照明が下から見える）
      this.hold.width = SCREEN_WIDTH;
      this.hold.height = SCREEN_HEIGHT;
      drawLyricScreen(this.hold.getContext("2d")!, this.role as LyricScreen, { kind: "frame", video }, { brightness: this.state!.lyricBrightness });
      return;
    }
    this.hold.width = video.videoWidth;
    this.hold.height = video.videoHeight;
    this.hold.getContext("2d")!.drawImage(video, 0, 0);
  }

  // 次の曲を、使っていない方の動画に読み込んでおく
  private preload(s: OutputState, index: number) {
    const next = index + 1;
    if (!s.range || next >= s.songs.length || s.songs[next].startSec >= s.range.endSec) return;
    const spare = this.slots.find((sl) => sl !== this.active);
    spare?.load(next, this.urlOf(s, next));
  }

  private seekTo(slot: Slot, sec: number): Promise<void> {
    slot.seeking = true;
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        slot.video.removeEventListener("seeked", done);
        slot.seeking = false;
        this.settleUntil = performance.now() + SETTLE_MS;
        resolve();
      };
      const timer = setTimeout(done, SEEK_TIMEOUT_MS);
      slot.video.addEventListener("seeked", done);
      slot.video.currentTime = sec;
    });
  }

  // シークが終わる頃の期待位置へ飛ぶ。かかった時間を測って、次回以降の見込みに使う
  private async seekToExpected(slot: Slot, s: OutputState) {
    const issued = performance.now();
    await this.seekTo(slot, this.seekPosAt(s, nowEpochMs() + this.seekLatencySec * 1000, slot));
    this.seekLatencySec = (this.seekLatencySec + (performance.now() - issued) / 1000) / 2;
  }

  private async transport(slot: Slot) {
    const s = this.state!;
    const token = this.token;
    const { video } = slot;
    // 映像がない曲は、動かすものがない（NO VIDEO を出す）
    if (!slot.url) return;
    video.playbackRate = 1;
    if (s.phase === "paused") {
      video.pause();
      await this.seekTo(slot, this.seekPosAt(s, nowEpochMs(), slot));
      return;
    }
    const expected = this.seekPosAt(s, nowEpochMs() + this.seekLatencySec * 1000, slot);
    if (Math.abs(video.currentTime - expected) > SKIP_SEEK_SEC) await this.seekToExpected(slot, s);
    // 待っている間に別の操作が来ていたら何もしない
    if (token !== this.token || slot !== this.active) return;
    // 音声が鳴り出す前なら、曲の頭で待つ。先に再生すると、音声より映像が先に進んでしまう。
    // オフセットがマイナスなら、動画の位置が 0 になるまで、その分だけさらに待つ（それまでは 0 秒目で止めて黒を出す）
    const untilStartSec = s.songs[slot.index].startSec + Math.max(0, -this.offsetOf(s, slot.index)) - this.posAt(s, nowEpochMs());
    if (untilStartSec > 0) {
      await new Promise((resolve) => setTimeout(resolve, untilStartSec * 1000));
      if (token !== this.token || slot !== this.active) return;
    }
    this.settleUntil = performance.now() + SETTLE_MS;
    // 再生の開始前に pause されると（一時停止・停止・別の状態での切り替え）AbortError で拒否されるが、障害ではない。
    // 報告するのは、動画そのものが読み込めないときだけ
    await video.play().catch(() => video.error && this.reportError(slot));
  }

  private onFrame(slot: Slot, meta: VideoFrameCallbackMetadata) {
    if (slot.lastMediaTime !== null) {
      const step = meta.mediaTime - slot.lastMediaTime;
      if (step > 0.001 && step < slot.frameDurSec * 1.5) slot.frameDurSec = step;
    }
    slot.lastMediaTime = meta.mediaTime;

    const s = this.state;
    // シーク中は古い位置のフレームが届き続けるので補正しない（補正すると連続でシークし直す）
    if (!s || slot !== this.active || slot.seeking || s.phase !== "playing" || s.syncTest) return;
    const expected = this.localAt(s, performance.timeOrigin + meta.expectedDisplayTime, slot);
    // 動画の範囲外（頭より前や終わり付近）は、合わせる位置がないので補正も集計もしない
    if (expected <= 0 || expected >= slot.video.duration - 0.2) return;
    const driftSec = meta.mediaTime - expected;
    if (performance.now() >= this.settleUntil) this.drift.add(driftSec, slot.frameDurSec);
    const c = correct(driftSec, slot.frameDurSec);
    if (c.kind === "seek") {
      this.seekCount++;
      void this.seekToExpected(slot, s);
    } else slot.video.playbackRate = c.rate;
  }

  // onScreen のとき、<video> ではなく canvas を見せる（リリックの出力、または映像がない曲の NO VIDEO）
  private show(opacity: { video: number; hold: number; cover: number; still: number; flash: number }, onScreen = this.composited) {
    for (const slot of this.slots) slot.video.style.opacity = !onScreen && slot === this.active ? String(opacity.video) : "0";
    this.screen.style.opacity = onScreen ? String(opacity.video) : "0";
    this.hold.style.opacity = String(opacity.hold);
    this.cover.style.opacity = String(opacity.cover);
    this.still.style.opacity = String(opacity.still);
    this.flash.style.opacity = String(opacity.flash);
  }

  private setStill(url: string | null) {
    const next = url ?? "";
    if (this.still.getAttribute("src") !== next) {
      if (next) this.still.src = next;
      else this.still.removeAttribute("src");
    }
  }

  private render = () => {
    requestAnimationFrame(this.render);
    const s = this.state;
    const now = nowEpochMs();
    const black = { video: 0, hold: 0, cover: 1, still: 0, flash: 0 };
    if (!s) return this.show(black);

    if (s.syncTest) {
      this.setStill(null);
      return this.show({ ...black, flash: isFlashing(expectedPos(s.syncTest, now) + this.offsetSec(s)) ? 1 : 0 });
    }
    if (s.phase === "standby") {
      this.setStill(s.images[this.kind === "lyric" ? "standbyLyric" : "standbyMotion"]);
      return this.show({ ...black, cover: 0, still: 1 });
    }
    if (s.phase === "ended" && s.endedAtEpochMs !== null) return this.renderEnded(s, s.endedAtEpochMs - this.offsetSec(s) * 1000, now);
    if (!s.range) return this.show(black);

    const v = visualAt(s.songs, s.range, s.transition, this.posAt(s, now));
    if (v.kind === "ended") {
      const endAt = s.anchor ? s.anchor.atEpochMs + (s.range.endSec - s.anchor.posSec) * 1000 - this.offsetSec(s) * 1000 : now;
      return this.renderEnded(s, endAt, now);
    }
    // 再生中に曲の境目を越えたら、先読みした次の曲へ切り替える
    if (this.active?.index !== v.index) this.activate(v.index, s.phase === "playing" && this.active?.index === v.index - 1);
    this.preload(s, v.index);
    if (v.crossfade === 0) this.holdVisible = false;
    this.setStill(null);
    // 範囲外の間は、動画を止めて黒を出す。曲の長さは動画によらないので、次の曲へは音源の尺で切り替わる
    const outside = !!this.active && this.outside(s, now, this.active);
    // 合成する出力は、範囲外でも照明を描くので、canvas は出したままにする
    const noVideo = this.urlOf(s, v.index) === "";
    const onScreen = this.composited || noVideo;
    if (this.composited) this.drawLyric(s, v.index, now);
    else if (noVideo) drawMotionScreen(this.screenCtx, { kind: "none" });
    this.show({ video: outside && !onScreen ? 0 : 1, hold: this.holdVisible ? v.crossfade : 0, cover: 1 - v.opacity, still: 0, flash: 0 }, onScreen);
  };

  private drawLyric(s: OutputState, index: number, now: number) {
    const video = this.active?.video;
    const song = s.songs[index];
    const frame = !song.lyricUrl ? { kind: "none" as const } : video ? videoFrame(video, this.songLocalAt(s, now, index), song.lyricOffsetSec) : { kind: "outside" as const };
    const tracks = loadedLighting(song.lightingUrl)?.tracks;
    const stage = tracks && screenLightsAt(tracks, this.posAt(s, now) - song.startSec);
    drawLyricScreen(this.screenCtx, this.role as LyricScreen, frame, { stage, brightness: s.lyricBrightness });
  }

  // 通しの終了後は、音声を止めて映像を黒にし、終了画像を黒からフェードインする。リハーサルは黒のまま待機に戻る
  private renderEnded(s: OutputState, endAt: number, now: number) {
    for (const slot of this.slots) slot.video.pause();
    const image = this.kind === "lyric" ? s.images.endLyric : s.images.endMotion;
    const shown = s.mode === "live" ? image : null;
    this.setStill(shown);
    const t = (now - endAt) / 1000;
    const fade = s.endFadeSec > 0 ? Math.max(0, Math.min(1, t / s.endFadeSec)) : t >= 0 ? 1 : 0;
    this.show({ video: 0, hold: 0, cover: 1, still: shown ? fade : 0, flash: 0 });
  }
}
