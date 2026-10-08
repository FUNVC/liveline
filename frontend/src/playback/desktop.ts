// Electron の preload が公開する API（desktop/electron/preload.cjs）。ブラウザで開いたときはない

import type { OutputRole } from "@liveline/shared";

export type DisplayInfo = {
  id: string;
  label: string;
  width: number;
  height: number;
  refreshRate: number;
  isPrimary: boolean;
};

// disconnected: 割り当てたディスプレイが外れた。reconnected: 同じディスプレイが戻り、出力ウィンドウを開き直した。
// closed: 出力ウィンドウだけが閉じられた。crashed: 出力ウィンドウが落ちた・固まったので、読み込み直した
export type OutputEvent = { role: OutputRole; type: "disconnected" | "reconnected" | "closed" | "crashed" };

// AI 環境（Python 環境とモデル）の取得の進捗。percent は分からないとき null
export type AiSetupProgress = { label: string; percent: number | null };

export type DesktopApi = {
  listDisplays(): Promise<DisplayInfo[]>;
  openOutput(role: OutputRole, displayId: string): Promise<void>;
  closeOutputs(): Promise<void>;
  // zip の保存先を選ぶダイアログ（既存のファイルは上書きの確認が出る）。キャンセルは null
  chooseSaveZip(defaultName: string): Promise<string | null>;
  // 読み込む zip を選ぶダイアログ。キャンセルは null
  chooseZip(): Promise<string | null>;
  // AI 環境を、このアプリが取得して起動するか。dev では task dev が起動するので false
  aiManaged(): Promise<boolean>;
  // AI 環境を取得して起動する。完了で null、失敗でメッセージ
  aiSetup(): Promise<string | null>;
  onAiSetupProgress(listener: (progress: AiSetupProgress) => void): () => void;
  // DMX 送信プロセスを起動してケーブルを開く。見つからない・開けないときは例外
  dmxOpen(): Promise<void>;
  // 消灯してから閉じる
  dmxClose(): Promise<void>;
  // 全チャンネルの現在値（512 要素）。送信プロセスは、最後に受け取った値を送り続ける
  dmxFrame(frame: Uint8Array): void;
  // 開いた後の送信失敗（ケーブルが抜けた、など）
  onDmxError(listener: (message: string) => void): () => void;
  onOutputEvent(listener: (event: OutputEvent) => void): () => void;
  // 同梱の server が異常終了し、起動し直すとき
  onServerRestart(listener: () => void): () => void;
  // 出力ウィンドウ向け。操作画面が異常終了し、出力を今の表示のまま止めるとき
  onFreeze(listener: () => void): () => void;
};

declare global {
  interface Window {
    desktop?: DesktopApi;
  }
}
