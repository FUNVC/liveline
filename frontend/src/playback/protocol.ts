// 操作画面と映像出力ウィンドウの間のメッセージ。同じオリジンのウィンドウ同士で BroadcastChannel を使う。
// 出力ウィンドウは、最新の OutputState だけで表示が決まる。そのため、開き直し・再接続・再試行では
// 出力ウィンドウが hello を送り、操作画面が最新の OutputState を返せば元の状態に戻る。

import type { LiveImageSlot, LiveSettings, OutputRole, OutputSettings } from "@liveline/shared";
import type { Anchor } from "./clock";
import type { SessionState } from "./session";
import type { Mode, Plan, Range, Span } from "./timeline";

export const CHANNEL_NAME = "textalive-output";

// 操作画面の中に出すプレビュー。補正は 0 で、障害の通知は受けない
export type PreviewRole = "previewLyric" | "previewMotion";
export type Role = OutputRole | PreviewRole;

export const ROLE_LABELS: Record<OutputRole, string> = { lyricA: "リリック（左）", lyricB: "リリック（右）", motion: "モーション" };

export const mediaKindOf = (role: Role): "lyric" | "motion" => (role === "motion" || role === "previewMotion" ? "motion" : "lyric");

export type OutputSong = Span & { lyricUrl: string; motionUrl: string; lyricOffsetSec: number; motionOffsetSec: number; lightingUrl: string };

export type OutputPhase = "standby" | "playing" | "paused" | "ended";

export type OutputState = {
  type: "state";
  songs: OutputSong[];
  mode: Mode | null;
  range: Range | null;
  phase: OutputPhase;
  // playing のときの基準
  anchor: Anchor | null;
  // paused のときの位置
  posSec: number;
  endedAtEpochMs: number | null;
  transition: LiveSettings["transition"];
  endFadeSec: number;
  // 開始前・終了後の画像の URL
  images: Record<LiveImageSlot, string | null>;
  offsetsMs: Record<OutputRole, number>;
  lyricBrightness: number;
  lightingEnabled: OutputSettings["lightingEnabled"];
  // 同期確認用のテスト再生。あれば他の表示より優先する
  syncTest: Anchor | null;
};

// 出力ウィンドウが測った、音声の基準時計に対する映像のずれ
export type DriftReport = {
  type: "drift";
  role: OutputRole;
  frameDurMs: number;
  count: number;
  maxAbsMs: number;
  p95AbsMs: number;
  overFrameCount: number;
  seekCount: number;
  droppedFrames: number;
  totalFrames: number;
};

export type ToOutput = OutputState | { type: "retry"; role: Role } | { type: "resetDrift" };

export type FromOutput =
  | { type: "hello"; role: Role }
  | DriftReport
  | { type: "error"; role: Role; songIndex: number; asset: "lyric" | "motion" | "lighting"; reason: string };

export type Message = ToOutput | FromOutput;

// 致命的なエラーで止まっているときも、出力は一時停止と同じ表示（保持できる最後のフレームで静止）にする
const PHASES: Record<SessionState["status"], OutputPhase> = {
  standby: "standby",
  playing: "playing",
  paused: "paused",
  fatal: "paused",
  ended: "ended",
};

export function buildOutputState(
  session: SessionState,
  plan: Plan,
  settings: Pick<LiveSettings, "transition" | "endFadeSec">,
  images: OutputState["images"],
  outputs: Pick<OutputSettings, "offsetsMs" | "lyricBrightness" | "lightingEnabled">,
  syncTest: Anchor | null,
): OutputState {
  return {
    type: "state",
    songs: plan.songs.map(({ startSec, durationSec, lyricUrl, motionUrl, lyricOffsetSec, motionOffsetSec, lightingUrl }) => ({
      startSec,
      durationSec,
      lyricUrl,
      motionUrl,
      lyricOffsetSec,
      motionOffsetSec,
      lightingUrl,
    })),
    mode: session.mode,
    range: session.range,
    phase: PHASES[session.status],
    anchor: session.anchor,
    posSec: session.posSec,
    endedAtEpochMs: session.endedAtEpochMs,
    transition: settings.transition,
    endFadeSec: settings.endFadeSec,
    images,
    offsetsMs: outputs.offsetsMs,
    lyricBrightness: outputs.lyricBrightness,
    lightingEnabled: outputs.lightingEnabled,
    syncTest,
  };
}

// 別ウィンドウは performance.now() の原点が違うので、時刻は epoch ms で受け渡す
export const nowEpochMs = () => performance.timeOrigin + performance.now();
