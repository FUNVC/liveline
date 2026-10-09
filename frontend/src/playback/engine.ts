// 再生の中枢。画面（タブ）の表示・非表示から独立して動くよう、モジュールに 1 つだけ持つ。
// 再生の状態（Session）、音声出力、映像出力ウィンドウへの配信、出力の障害の把握をつなぐ。

import { notifications } from "@mantine/notifications";
import {
  DEFAULT_LIVE_SETTINGS,
  DEFAULT_OUTPUT_SETTINGS,
  LIVE_IMAGE_SLOTS,
  OUTPUT_ROLES,
  type Live,
  type OutputRole,
  type OutputSettings,
} from "@liveline/shared";
import { useSyncExternalStore } from "react";
import { api, saveLiveInOrder } from "../shared/api";
import { errorMessage } from "../shared/format";
import { notifyError } from "../shared/notify";
import { createAudioPlayer } from "./audioDriver";
import type { Anchor } from "./clock";
import { planFromLive, type Problem, type SongSource } from "./plan";
import { probeProblems } from "./preflight";
import {
  buildOutputState,
  CHANNEL_NAME,
  nowEpochMs,
  ROLE_LABELS,
  type DriftReport,
  type Message,
  type OutputState,
} from "./protocol";
import { Session, type SessionState } from "./session";
import { SYNC_BEATS } from "./syncTest";
import { buildPlan, type Mode, type Plan } from "./timeline";

export type OutputStatus = { connected: boolean; error: string | null };

export type EngineSnapshot = {
  live: Live | null;
  plan: Plan;
  session: SessionState;
  // 直近の事前チェックの結果。まだ行っていなければ null
  preflight: { problems: Problem[] } | null;
  checking: boolean;
  outputs: Record<OutputRole, OutputStatus>;
  // 読み込んだライブの出力の設定。ライブがなければ既定
  settings: OutputSettings;
  syncTesting: boolean;
};

// 出力ウィンドウごとの、映像のずれの直近の集計。毎秒届くので、再生の状態とは別に購読する（全画面を描き直さないため）
export type DriftSnapshot = Partial<Record<OutputRole, DriftReport>>;

const TICK_MS = 100;
// 出力ウィンドウは 1 秒ごとにずれを報告する。これだけ途絶えたら、落ちたか固まったとみなして未接続にする
const SILENT_MS = 3000;
// 同期確認用のテストの長さ（開始の余裕を含む）
const SYNC_TEST_MS = (SYNC_BEATS + 2) * 1000;

const warn = (title: string, message: string) => notifications.show({ color: "red", title, message, autoClose: false });

class PlaybackEngine {
  private channel = new BroadcastChannel(CHANNEL_NAME);
  private audio = createAudioPlayer(
    () => this.session.plan,
    (reason) => this.fatal(reason),
  );
  private session = new Session(
    {
      now: nowEpochMs,
      audio: this.audio,
      onChange: (session) => {
        this.update({ session });
        this.publish();
      },
    },
    buildPlan([]),
  );
  private listeners = new Set<() => void>();
  private snapshot: EngineSnapshot;
  private driftListeners = new Set<() => void>();
  private drift: DriftSnapshot = {};
  // 出力ウィンドウから最後に届いた hello か drift の時刻（performance.now()）
  private lastHeard: Partial<Record<OutputRole, number>> = {};
  private syncAnchor: Anchor | null = null;
  private syncTimer: ReturnType<typeof setTimeout> | null = null;
  private loadSeq = 0;
  // 選ばれた素材の不足（読み込めるかは事前チェックで確かめる）
  private selectionProblems: Problem[] = [];
  // 今の再生計画を作ったライブ。別のライブへ移ったときに、前のライブの計画を引き継がないために持つ
  private planLiveId: string | null = null;
  // 書き出し・AI 解析など、再生を始める前に終えておく処理が動いているときの理由
  private busyReason: () => string | null = () => null;

  constructor() {
    this.snapshot = {
      live: null,
      plan: this.session.plan,
      session: this.session.state,
      preflight: null,
      checking: false,
      outputs: { lyricA: DISCONNECTED, lyricB: DISCONNECTED, motion: DISCONNECTED },
      settings: DEFAULT_OUTPUT_SETTINGS,
      syncTesting: false,
    };
    this.channel.onmessage = (e: MessageEvent<Message>) => this.onMessage(e.data);
    setInterval(() => this.session.tick(), TICK_MS);
    setInterval(() => this.markSilentOutputs(), SILENT_MS / 3);
    // 閉じる・読み込み直すと音声と再生の状態が消える。Electron では main がこれを受けて確認を出す
    window.addEventListener("beforeunload", (e) => {
      const { status } = this.session.state;
      if (status === "playing" || status === "paused") e.preventDefault();
    });
    window.desktop?.onOutputEvent(({ role, type }) => {
      if (type === "reconnected") {
        notifications.show({ color: "green", message: `${ROLE_LABELS[role]}の画面が再接続され、出力を復帰しました` });
        return;
      }
      this.setOutput(role, { connected: false });
      warn(
        `${ROLE_LABELS[role]}の出力が止まりました`,
        type === "disconnected"
          ? "ディスプレイの接続が切れました。再接続すると自動で復帰します。ほかの出力と再生は続いています"
          : type === "crashed"
            ? "出力ウィンドウが異常終了したので、読み込み直しています。ほかの出力と再生は続いています"
            : "出力ウィンドウが閉じられました。「この出力を再試行」で開き直せます。ほかの出力と再生は続いています",
      );
    });
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = () => this.snapshot;

  subscribeDrift = (listener: () => void) => {
    this.driftListeners.add(listener);
    return () => this.driftListeners.delete(listener);
  };

  getDrift = () => this.drift;

  private setDrift(drift: DriftSnapshot) {
    this.drift = drift;
    for (const listener of this.driftListeners) listener();
  }

  /** 再生を始める前に終えておく処理（書き出し・AI 解析）が動いていれば、その理由を返す関数を渡す */
  setBusyReason(read: () => string | null) {
    this.busyReason = read;
  }

  position(): number {
    return this.session.position();
  }

  /** いま出力している音の左右のピーク（0〜1） */
  audioLevels(): [number, number] {
    return this.audio.levels();
  }

  /** 同期確認のテスト再生中の基準。照明の点滅が、音・映像と同じ時刻に出るために使う。テスト中でなければ null */
  syncTestAnchor(): Anchor | null {
    return this.syncAnchor;
  }

  private update(patch: Partial<EngineSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }

  private setOutput(role: OutputRole, patch: Partial<OutputStatus>) {
    const { outputs } = this.snapshot;
    this.update({ outputs: { ...outputs, [role]: { ...outputs[role], ...patch } } });
  }

  /** 最後に出力へ送った状態。操作画面のプレビューが、出力と同じ規則で見せ方を決めるのに使う */
  outputState(): OutputState {
    return (this.output ??= this.buildOutput());
  }

  private output: OutputState | null = null;

  private publish() {
    this.output = this.buildOutput();
    this.channel.postMessage(this.output);
  }

  private buildOutput(): OutputState {
    const { live, plan, session, settings } = this.snapshot;
    const liveSettings = live?.settings ?? DEFAULT_LIVE_SETTINGS;
    const images = Object.fromEntries(
      LIVE_IMAGE_SLOTS.map((slot) => {
        const file = liveSettings.images[slot];
        return [slot, live && file ? api.liveImageUrl(live.id, slot, file) : null];
      }),
    ) as OutputState["images"];
    return buildOutputState(session, plan, liveSettings, images, settings, this.syncAnchor);
  }

  private onMessage(msg: Message) {
    if (msg.type === "drift") {
      this.lastHeard[msg.role] = performance.now();
      this.setDrift({ ...this.drift, [msg.role]: msg });
      // 一時的に固まっていた出力が報告を再開した。操作画面を読み込み直したあとも hello は来ないので、ここで今の状態を送る
      if (!this.snapshot.outputs[msg.role].connected) {
        this.setOutput(msg.role, { connected: true });
        this.publish();
      }
    } else if (msg.type === "hello") {
      this.publish();
      if (msg.role in this.snapshot.outputs) {
        this.lastHeard[msg.role as OutputRole] = performance.now();
        this.setOutput(msg.role as OutputRole, { connected: true, error: null });
      }
    } else if (msg.type === "error" && msg.role in this.snapshot.outputs) {
      const role = msg.role as OutputRole;
      const song = this.snapshot.plan.songs[msg.songIndex];
      const reason = `${song?.name ?? "曲"}の${ASSET_LABELS[msg.asset]}: ${msg.reason}`;
      this.setOutput(role, { error: reason });
      warn(`${ROLE_LABELS[role]}の出力でエラー`, `${reason}。ほかの出力と再生は続いています`);
    }
  }

  private markSilentOutputs() {
    const now = performance.now();
    for (const role of OUTPUT_ROLES) {
      if (this.snapshot.outputs[role].connected && now - (this.lastHeard[role] ?? 0) > SILENT_MS) this.setOutput(role, { connected: false });
    }
  }

  private fatal(reason: string) {
    if (this.session.state.status !== "playing") return;
    this.session.fail(reason);
    warn("再生を止めました", `${reason}。原因を解消してから、再開してください`);
  }

  // --- ライブと素材 ---

  // ページを開いて読み込んだライブを反映する。engine がすでに同じ内容を持っていれば、計画を読み直さない。
  // ZIP の取り込みなどで中身が変わっていれば読み直す（出力の設定は engine が持つので比べない）
  syncLive(live: Live) {
    const current = this.snapshot.live;
    const withoutOutputs = (l: Live) => JSON.stringify({ ...l, settings: { ...l.settings, outputs: null } });
    if (current?.id === live.id && withoutOutputs(current) === withoutOutputs(live)) return Promise.resolve();
    return this.setLive(live);
  }

  async setLive(live: Live | null) {
    // 出力の設定は engine が変えて保存する。画面が持っている同じライブの内容は、出力の設定が古いことがあるので使わない
    const current = this.snapshot.live;
    if (live && current?.id === live.id) live = { ...live, settings: { ...live.settings, outputs: current.settings.outputs } };
    this.applySettings(live?.settings.outputs ?? DEFAULT_OUTPUT_SETTINGS);
    this.update({ live, preflight: null });
    await this.refresh();
  }

  private applySettings(settings: OutputSettings) {
    if (settings.audioDeviceId !== this.snapshot.settings.audioDeviceId) {
      this.audio.setDevice(settings.audioDeviceId).catch(notifyError);
    }
    this.update({ settings });
  }

  // 台帳を読み直して再生計画を作る。曲順・素材が変わっていれば、再生は待機に戻る
  private async refresh() {
    const seq = ++this.loadSeq;
    const { live } = this.snapshot;
    const sources = new Map<string, SongSource>();
    const failed = new Set<string>();
    if (live) {
      await Promise.all(
        [...new Set(live.setlist.map((item) => item.songId))].map(async (songId) => {
          try {
            const [project, versions] = await Promise.all([api.getProject(live.id, songId), api.listVersions(live.id, songId)]);
            sources.set(songId, { name: project.name, audio: project.audio, versions });
          } catch {
            // 読み込めない曲は、事前チェックで不足として出る
            failed.add(songId);
          }
        }),
      );
    }
    if (seq !== this.loadSeq) return;
    // 待機以外では、取得に失敗したら前回の計画のまま続ける。作り直すと読み込めない曲が尺 0 になり、計画が変わったとみなされて待機に戻ってしまう。
    // 別のライブへ移ったときは、前のライブの計画を残さない。残すと、事前チェックが前のライブの素材を調べて問題なしになる
    if (live && failed.size > 0 && this.session.state.status !== "standby" && this.planLiveId === live.id) {
      // 計画は古いままで、失敗した曲以外も最新の選択が反映されていない。事前チェックが問題なしにならないよう、全項目を不足として残す
      this.selectionProblems = live.setlist.map((item) => ({
        itemId: item.id,
        songName: this.snapshot.plan.songs.find((song) => song.itemId === item.id)?.name ?? "（読み込めない曲）",
        asset: "音源",
        reason: failed.has(item.songId) ? "曲を読み込めません" : "ほかの曲を読み込めず、最新の選択を確かめられません",
      }));
      return;
    }
    this.planLiveId = live?.id ?? null;
    const { plan, problems } = live ? planFromLive(live, sources) : { plan: buildPlan([]), problems: [] };
    this.selectionProblems = problems;
    if (this.session.setPlan(plan)) warn("再生を止めました", "セットリストの曲順か素材が変わったので、待機に戻しました");
    this.update({ plan });
    this.publish();
  }

  // scope が null ならセットリスト全体、そうでなければその項目だけを確かめる
  private async runPreflight(scope: ReadonlySet<string> | null): Promise<Problem[]> {
    this.update({ checking: true });
    try {
      await this.refresh();
      const { plan } = this.snapshot;
      const ids = scope ?? new Set(plan.songs.map((song) => song.itemId));
      const selection = this.selectionProblems.filter((p) => !scope || scope.has(p.itemId));
      const problems = [...selection, ...(await probeProblems(plan, ids))];
      this.update({ preflight: { problems } });
      return problems;
    } finally {
      this.update({ checking: false });
    }
  }

  checkAll() {
    return this.runPreflight(null);
  }

  // --- 再生の操作 ---

  /** 事前チェックで不足がなければ、itemId の曲の先頭から再生する。通しは、その曲以降を順に再生する */
  async start(mode: Mode, itemId: string) {
    const busy = this.busyReason();
    if (busy) {
      warn("再生を始められません", busy);
      return;
    }
    this.endSyncTest();
    const problems = await this.runPreflight(mode === "rehearsal" ? new Set([itemId]) : null);
    if (problems.length > 0) {
      warn("再生を始められません", "素材に問題があります。内容は「事前チェック」に表示しています");
      return;
    }
    const index = this.snapshot.plan.songs.findIndex((song) => song.itemId === itemId);
    if (index < 0) return;
    await this.session.start(mode, index).catch(notifyError);
  }

  pause() {
    this.session.pause();
  }

  resume() {
    return this.session.resume().catch((e) => warn("再開できません", errorMessage(e)));
  }

  stop() {
    this.session.stop();
  }

  /** index の曲の中で位置を動かす。いまの曲が index でなければ何もしない */
  seek(posSec: number, index: number) {
    return this.session.seek(posSec, index).catch(notifyError);
  }

  // --- 出力 ---

  /** 読み込んだライブの出力の設定を変えて、ライブに保存する */
  setOutputSettings(settings: OutputSettings) {
    const { live } = this.snapshot;
    if (!live) return;
    this.applySettings(settings);
    this.update({ live: { ...live, settings: { ...live.settings, outputs: settings } } });
    this.publish();
    saveLiveInOrder(() => api.saveOutputs(live.id, settings)).catch(notifyError);
  }

  async openOutputs() {
    const desktop = window.desktop;
    if (!desktop) {
      warn("出力ウィンドウを開けません", "別画面への出力は、デスクトップアプリ（Electron）でだけ使えます");
      return;
    }
    for (const role of OUTPUT_ROLES) {
      const displayId = this.snapshot.settings.displayIds[role];
      if (displayId) await desktop.openOutput(role, displayId).catch(notifyError);
    }
  }

  async closeOutputs() {
    await window.desktop?.closeOutputs();
    this.update({ outputs: { lyricA: DISCONNECTED, lyricB: DISCONNECTED, motion: DISCONNECTED } });
  }

  /** 1 つの出力だけをやり直す。音声・ほかの出力・基準時計は止めない */
  retryOutput(role: OutputRole) {
    const { outputs, settings } = this.snapshot;
    this.setOutput(role, { error: null });
    const displayId = settings.displayIds[role];
    if (!outputs[role].connected && displayId) {
      window.desktop?.openOutput(role, displayId).catch(notifyError);
    } else {
      this.channel.postMessage({ type: "retry", role } satisfies Message);
    }
  }

  // --- 同期確認 ---

  /** 出力ウィンドウのずれの集計をやり直す。補正を変えたあとに、その効果だけを見るため */
  resetDrift() {
    this.channel.postMessage({ type: "resetDrift" } satisfies Message);
    this.setDrift({});
  }

  async startSyncTest() {
    if (this.session.state.status !== "standby") return;
    this.endSyncTest();
    try {
      this.syncAnchor = await this.audio.startSyncTest();
    } catch (e) {
      notifyError(e);
      return;
    }
    this.update({ syncTesting: true });
    this.publish();
    this.syncTimer = setTimeout(() => this.endSyncTest(), SYNC_TEST_MS);
  }

  endSyncTest() {
    if (this.syncTimer) clearTimeout(this.syncTimer);
    this.syncTimer = null;
    if (!this.syncAnchor) return;
    this.syncAnchor = null;
    this.audio.stop();
    this.update({ syncTesting: false });
    this.publish();
  }
}

const DISCONNECTED: OutputStatus = { connected: false, error: null };

const ASSET_LABELS = { lyric: "リリック映像", motion: "モーション映像", lighting: "照明の演出データ" } as const;

export const engine = new PlaybackEngine();

export const useEngine = () => useSyncExternalStore(engine.subscribe, engine.getSnapshot);

export const useDrift = () => useSyncExternalStore(engine.subscribeDrift, engine.getDrift);

// 本番再生中は編集や書き出しを止める。status が変わったときだけ再描画する
export const usePlaying = () => useSyncExternalStore(engine.subscribe, () => engine.getSnapshot().session.status === "playing");
