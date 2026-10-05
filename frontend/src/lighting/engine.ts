// 照明の出力。画面（タブ）の表示・非表示から独立して動くよう、モジュールに 1 つだけ持つ。
// 一定間隔で「今の場面」から全チャンネルの値を作り、Electron の DMX 送信プロセスへ渡す。

import { notifications } from "@mantine/notifications";
import { useSyncExternalStore } from "react";
import { expectedPos } from "../playback/clock";
import { engine as playback } from "../playback/engine";
import { nowEpochMs } from "../playback/protocol";
import { notifyError } from "../shared/notify";
import { EFFECT_NAMES, type Effect, type EffectName } from "@textalive/shared";
import { composeFrame, type Scene } from "./frame";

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
const SYNC: Scene = { kind: "sync" };

const DEFAULT_EFFECT: Effect = { name: EFFECT_NAMES[0], speed: 0.5, color: [255, 0, 0], brightness: 1 };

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

  // 曲ごとの演出データができるまで、再生の開始後は消灯のままにする。待機中だけ、DMX タブの場面と同期確認を出す
  private tick = () => {
    const { settings, session } = playback.getSnapshot();
    const anchor = playback.syncTestAnchor();
    const frame =
      session.status !== "standby"
        ? composeFrame(settings.fixtures, OFF, 0)
        : anchor
          ? composeFrame(settings.fixtures, SYNC, expectedPos(anchor, nowEpochMs()))
          : composeFrame(settings.fixtures, this.snapshot.scene, (performance.now() - this.sceneStartedAt) / 1000);
    window.desktop?.dmxFrame(frame);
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
        notifications.show({ color: "yellow", title: "照明の出力が開かれていません", message: "DMX タブで出力を開くと、照明が動きます。映像・音声は再生します" });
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

  selectEffect(name: EffectName) {
    const effect = { ...this.snapshot.effect, name };
    this.update({ effect });
    this.setScene({ kind: "effect", effect });
  }

  // 演出の速さ・色・明るさ。演出中なら、時刻は続けたまま反映する
  setEffect(patch: Partial<Omit<Effect, "name">>) {
    const effect = { ...this.snapshot.effect, ...patch };
    const scene = this.snapshot.scene.kind === "effect" ? { kind: "effect" as const, effect } : this.snapshot.scene;
    this.update({ effect, scene });
  }
}

export const lighting = new LightingEngine();

export const useLighting = () => useSyncExternalStore(lighting.subscribe, lighting.getSnapshot);
