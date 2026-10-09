// 再生まわりのキー割り当て。画面のキー表示（ボタンの Kbd）と実際の処理が食い違わないよう、ここだけで決める

export const RATES = [0.3, 0.5, 0.75, 1];
// RATES と同じ順で、1〜4 キーが割り当たる
export const RATE_KEYS = ["1", "2", "3", "4"];

// 秒数は、負なら戻る、正なら進む
export const SEEKS = [
  { key: "j", sec: -5 },
  { key: "k", sec: -2 },
  { key: "l", sec: 2 },
  { key: ";", sec: 5 },
];

// ←/→ で動かす秒数。Shift を押しながらで 1 コマ（30fps）
export const NUDGE_SEC = 0.1;
export const FRAME_SEC = 1 / 30;

export type TransportAction = { type: "seek"; sec: number } | { type: "rate"; rate: number };

export function transportAction(e: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): TransportAction | null {
  // Cmd+1 などのブラウザ・OS のショートカットとは重ねない
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    const sec = e.shiftKey ? FRAME_SEC : NUDGE_SEC;
    return { type: "seek", sec: e.key === "ArrowRight" ? sec : -sec };
  }
  const seek = SEEKS.find((s) => s.key === e.key);
  if (seek) return { type: "seek", sec: seek.sec };
  const rate = RATE_KEYS.indexOf(e.key);
  return rate >= 0 ? { type: "rate", rate: RATES[rate] } : null;
}

// スライダーが自分で受けるキー
const SLIDER_KEYS = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"];

// フォーカスのある部品が、そのキーを自分で受けるか。受けるなら、画面のキー操作は効かせない。
// スライダーは ←/→ などで値が動くので、再生位置まで一緒に動かさない。Space や Cmd+Z は、スライダーを動かしたあとも効かせる。
// 選択ボタン（ラジオ・チェックボックス）と選択欄は、マウスで選んだあともフォーカスが残るので、Space は再生・一時停止に使う
export function isTypingTarget(e: { key: string; target: EventTarget | null }): boolean {
  const el = e.target as HTMLElement;
  if (e.key === " " && (el.tagName === "SELECT" || (el.tagName === "INPUT" && ["radio", "checkbox"].includes(el.getAttribute("type") ?? "")))) return false;
  if (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.isContentEditable) return true;
  return el.getAttribute("role") === "slider" && SLIDER_KEYS.includes(e.key);
}

// 再生位置を sec 秒動かした先。曲の範囲に収める
export function seekTarget(currentSec: number, sec: number, durationSec: number): number {
  return Math.min(Math.max(currentSec + sec, 0), durationSec);
}
