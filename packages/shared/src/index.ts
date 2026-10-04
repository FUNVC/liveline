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
