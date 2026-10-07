// 照明の出力。画面（タブ）の表示・非表示から独立して動くよう、モジュールに 1 つだけ持つ。
// 一定間隔で「今の場面」から全チャンネルの値を作り、Electron の DMX 送信プロセスへ渡す。

import { notifications } from "@mantine/notifications";
import { useSyncExternalStore } from "react";
import { expectedPos } from "../playback/clock";
import { engine as playback } from "../playback/engine";
import type { Status as SessionStatus } from "../playback/session";
import { songIndexAt, type Plan } from "../playback/timeline";
import { nowEpochMs } from "../playback/protocol";
import { errorMessage } from "../shared/format";
import { notifyError } from "../shared/notify";
import { FIXTURE_IDS, type Effect, type LightingData, type FixtureId, type Rgb } from "@liveline/shared";
import { composeFrame, type Scene } from "./frame";
import { upgradeLighting, type LightingDataV2 } from "./editing";
import { compileTrack, type Track } from "./track";

export type LightingStatus = "closed" | "opening" | "open" | "error";

export type LightingSnapshot = {
  status: LightingStatus;
  error: string | null;
  scene: Scene;
  // 演出のパラメーター。場面を切り替えても保つ
  effect: Effect;
};

const FRAME_INTERVAL_MS = 25;

const OFF: Scene = { kind: "off" };

/** ライブが照明を使っている状態か。このときは、演出テストやプレビューより、再生位置の演出を優先する */
export const liveHoldsLighting = (status: SessionStatus) => status === "playing" || status === "paused" || status === "fatal";
const SYNC: Scene = { kind: "sync" };

const DEFAULT_EFFECT: Effect = { pattern: "solid", direction: "right", palette: "single", speed: 0.5, color: [255, 0, 0], brightness: 1 };

// DMX に出すのは LEDパーライトのレーンだけ
const compileParLight = ({ beats, beatsPerBar, lanes }: LightingData) => compileTrack({ beats, beatsPerBar, steps: lanes.parLight });

class LightingEngine {
  private listeners = new Set<() => void>();
  private snapshot: LightingSnapshot = {
    status: "closed",
    error: null,
    scene: { kind: "off" },
    effect: DEFAULT_EFFECT,
  };
  private timer: ReturnType<typeof setInterval> | null = null;
  // 場面を切り替えた時刻。演出の時刻 t は、ここからの経過時間
  private sceneStartedAt = performance.now();

  constructor() {
    playback.subscribe(this.warnIfClosed);
    playback.subscribe(this.loadTracks);
    this.loadTracks();
    window.desktop?.onDmxError((message) => {
      this.stopLoop();
      this.update({ status: "error", error: message });
      notifications.show({ color: "red", title: "照明の出力が止まりました", message: `${message}。映像・音声は続いています`, autoClose: false });
    });
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = () => this.snapshot;

  private update(patch: Partial<LightingSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }

  private stopLoop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  // 曲の編集画面が、音源の再生位置にある演出を確かめるためのプレビュー。待機中の照明プロファイルの場面より優先する
  private preview: { track: Track; position: () => number } | null = null;

  setPreview(preview: { track: Track; position: () => number } | null) {
    this.preview = preview;
  }

  // ライブの再生中・一時停止中・致命的エラーは、再生位置にある曲の演出データを引く。
  // それ以外（待機・終了）は、同期確認、曲の編集画面のプレビュー、照明プロファイルの場面の順に出す
  private tick = () => {
    const { settings, session, plan } = playback.getSnapshot();
    const { fixtures } = settings;
    const anchor = playback.syncTestAnchor();
    let frame: Uint8Array;
    if (!liveHoldsLighting(session.status)) {
      if (anchor) frame = composeFrame(fixtures, SYNC, expectedPos(anchor, nowEpochMs()));
      else if (this.preview) frame = composeFrame(fixtures, { kind: "track", track: this.preview.track }, this.preview.position());
      else frame = composeFrame(fixtures, this.snapshot.scene, (performance.now() - this.sceneStartedAt) / 1000);
    } else {
      // 再生中・一時停止・致命的エラーは、どれも再生位置から決まる。停止位置の状態が保たれる
      const pos = playback.position();
      const song = plan.songs[songIndexAt(plan.songs, pos)];
      const track = song && this.tracks.get(song.lightingUrl);
      frame = track ? composeFrame(fixtures, { kind: "track", track }, pos - song.startSec) : composeFrame(fixtures, OFF, 0);
    }
    this.lastFrame = frame;
    window.desktop?.dmxFrame(frame);
  };

  // 最後に送ったフレーム。画面で、いま器具に出している色を確かめるために使う
  private lastFrame: Uint8Array | null = null;

  /** 器具ごとに、いま送っている色。送っていない（出力が閉じている）ときと、アドレス未設定の器具は null */
  currentColors(): Record<FixtureId, Rgb | null> {
    const { fixtures } = playback.getSnapshot().settings;
    const frame = this.timer ? this.lastFrame : null;
    return Object.fromEntries(
      FIXTURE_IDS.map((id) => {
        const { address } = fixtures[id];
        return [id, frame && address !== null ? ([frame[address], frame[address + 1], frame[address + 2]] as Rgb) : null];
      }),
    ) as Record<FixtureId, Rgb | null>;
  }

  // 曲の演出データ。URL にバージョンの id が入っていて内容は変わらないので、読み込んだものを使い回す
  private tracks = new Map<string, Track>();
  private loading = new Set<string>();
  private lastPlan: Plan | null = null;

  private loadTracks = () => {
    const { plan } = playback.getSnapshot();
    if (plan === this.lastPlan) return;
    this.lastPlan = plan;
    for (const { lightingUrl: url, name } of plan.songs) {
      if (!url || this.tracks.has(url) || this.loading.has(url)) continue;
      this.loading.add(url);
      fetch(url)
        .then((res) => (res.ok ? (res.json() as Promise<LightingData | LightingDataV2>) : Promise.reject(new Error(`${res.status}`))))
        .then((data) => this.tracks.set(url, compileParLight(upgradeLighting(data))))
        .catch((e) => notifications.show({ color: "red", title: `${name}の演出データを読み込めません`, message: `${errorMessage(e)}。この曲の照明は消灯します` }))
        .finally(() => this.loading.delete(url));
    }
  };

  // 照明を使う設定なのにケーブルが開いていないまま再生を始めたら、警告する（再生は止めない）
  private warnIfClosed = (() => {
    let previous = playback.getSnapshot().session.status;
    return () => {
      const { settings, session } = playback.getSnapshot();
      const started = previous !== "playing" && session.status === "playing";
      previous = session.status;
      const used = Object.values(settings.fixtures).some((f) => f.address !== null);
      if (started && used && this.snapshot.status !== "open") {
        notifications.show({ color: "yellow", title: "照明の出力が開かれていません", message: "ライブの照明プロファイルで出力を開くと、照明が動きます。映像・音声は再生します" });
      }
    };
  })();

  async open() {
    const desktop = window.desktop;
    if (!desktop) {
      notifyError(new Error("照明の出力は、デスクトップアプリ（Electron）でだけ使えます"));
      return;
    }
    this.update({ status: "opening", error: null });
    try {
      await desktop.dmxOpen();
    } catch (e) {
      this.update({ status: "error", error: e instanceof Error ? e.message : String(e) });
      return;
    }
    this.update({ status: "open" });
    this.stopLoop();
    this.timer = setInterval(this.tick, FRAME_INTERVAL_MS);
  }

  async close() {
    this.stopLoop();
    await window.desktop?.dmxClose();
    this.update({ status: "closed", error: null });
  }

  private setScene(scene: Scene) {
    this.sceneStartedAt = performance.now();
    this.update({ scene });
  }

  blackout() {
    this.setScene({ kind: "off" });
  }

  lightOne(id: Extract<Scene, { kind: "single" }>["id"]) {
    this.setScene({ kind: "single", id });
  }

  // 光り方を変えたときは、演出を最初から出す。それ以外（向き・色・速さ・明るさ）は、演出中なら時刻を続けたまま反映する
  setEffect(patch: Partial<Effect>) {
    const effect = { ...this.snapshot.effect, ...patch };
    this.update({ effect });
    if (patch.pattern) this.setScene({ kind: "effect", effect });
    else if (this.snapshot.scene.kind === "effect") this.update({ scene: { kind: "effect", effect } });
  }
}

export const lighting = new LightingEngine();

export const useLighting = () => useSyncExternalStore(lighting.subscribe, lighting.getSnapshot);
