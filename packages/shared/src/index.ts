// frontend と server が共有する API の型

export type AudioInfo = {
  path: string;
  originalName: string;
  durationMs: number;
  sha256: string;
};

// 歌声で確認した結果（ローカル音源のミリ秒）。画面で持ち、プロジェクトには保存しない
export type CheckResult = {
  // [時刻, 強さ]
  onsets: [number, number][];
  // 発声区間の [開始, 終了]
  segments: [number, number][];
  // 単語の開始（キーは "フレーズ番号-単語番号"）を強制アラインメントで求めた位置
  forced: Record<string, number>;
};

export type Job = {
  status: "running" | "done" | "failed" | "cancelled";
  stage: string;
  error: string | null;
  result: CheckResult | null;
};

// server が中身を解釈する project.json のフィールド。残りは frontend だけが知る
export type ProjectCore = {
  schemaVersion: number;
  id: string;
  name: string;
  audio: AudioInfo | null;
};

export type SplitPhrase = { words: string[]; blockStart: boolean };

export type ProjectSummary = { id: string; name: string };

// 素材のバージョン。曲ごとの台帳（projects/<曲>/versions.json）に追記だけして、上書きしない
type VersionBase = {
  id: string;
  // 画面に出す名前
  name: string;
  // 登録日時（ISO 8601）
  createdAt: string;
  // 曲のディレクトリからの相対パス
  file: string;
  durationMs: number;
  width: number;
  height: number;
  fps: number;
};

// 書き出したリリック映像。制作元との差を見つけるため、書き出し時点の音源と歌詞の内容のハッシュを持つ
export type LyricVersion = VersionBase & {
  kind: "lyric";
  audioSha256: string;
  sceneHash: string;
  // 書き出しの内容（描画内容・設定・尺・音源）のハッシュ。同じ書き出しを二重に登録しないため
  signature: string;
};

export type MotionVersion = VersionBase & { kind: "motion" };

export type AssetVersion = LyricVersion | MotionVersion;

// モーション映像に使える解像度（16:9 の 1080p・1440p・2160p）
export const MOTION_SIZES: readonly (readonly [width: number, height: number])[] = [
  [1920, 1080],
  [2560, 1440],
  [3840, 2160],
];

// モーション映像の尺が曲の尺とこれ以上ずれていたら、画面で警告する
export const MOTION_DURATION_TOLERANCE_MS = 500;

// ライブで使う素材のバージョンは、曲ごとに明示して選ぶ。未選択は null
export type SetlistItem = {
  id: string;
  songId: string;
  lyricVersionId: string | null;
  motionVersionId: string | null;
};

// 曲間の映像の切り替え方式。音声は方式によらず、通常の音量で最後まで再生して次曲へつなぐ
export type TransitionMode = "cut" | "fadeOutIn" | "crossfade";

// 開始前・終了後の画像。リリック 2 画面は共通、モーション画面は別の画像
export const LIVE_IMAGE_SLOTS = ["standbyLyric", "standbyMotion", "endLyric", "endMotion"] as const;
export type LiveImageSlot = (typeof LIVE_IMAGE_SLOTS)[number];

export type LiveSettings = {
  transition: {
    mode: TransitionMode;
    // fadeOutIn で前曲の末尾を暗くする時間
    fadeOutSec: number;
    // fadeOutIn で次曲の冒頭を明るくする時間。crossfade の溶け込む時間にも使う
    fadeInSec: number;
  };
  // 最終曲の終了後、黒から終了画像へフェードインする時間
  endFadeSec: number;
  // lives/<id>/images/ にある画像のファイル名。未指定は null。画像の登録は専用の API で行う
  images: Record<LiveImageSlot, string | null>;
};

export const MAX_FADE_SEC = 10;

export const DEFAULT_LIVE_SETTINGS: LiveSettings = {
  transition: { mode: "fadeOutIn", fadeOutSec: 1, fadeInSec: 1 },
  endFadeSec: 1,
  images: { standbyLyric: null, standbyMotion: null, endLyric: null, endMotion: null },
};

export type Live = {
  id: string;
  name: string;
  setlist: SetlistItem[];
  settings: LiveSettings;
};

export type LiveSummary = { id: string; name: string };
