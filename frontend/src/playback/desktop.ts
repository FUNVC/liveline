// Electron の preload が公開する API（desktop/electron/preload.cjs）。ブラウザで開いたときはない

import type { OutputRole } from "./protocol";

export type DisplayInfo = {
  id: string;
  label: string;
  width: number;
  height: number;
  refreshRate: number;
  isPrimary: boolean;
};

// disconnected: 割り当てたディスプレイが外れた。reconnected: 同じディスプレイが戻り、出力ウィンドウを開き直した。
// closed: 出力ウィンドウだけが閉じられた
export type OutputEvent = { role: OutputRole; type: "disconnected" | "reconnected" | "closed" };

export type DesktopApi = {
  listDisplays(): Promise<DisplayInfo[]>;
  openOutput(role: OutputRole, displayId: string): Promise<void>;
  closeOutputs(): Promise<void>;
  // フォルダ選択ダイアログ。キャンセルは null
  chooseFolder(): Promise<string | null>;
  onOutputEvent(listener: (event: OutputEvent) => void): () => void;
};

declare global {
  interface Window {
    desktop?: DesktopApi;
  }
}
