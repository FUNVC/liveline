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

export type TransportAction = { type: "seek"; sec: number } | { type: "rate"; rate: number };

export function transportAction(e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean }): TransportAction | null {
  // Cmd+1 などのブラウザ・OS のショートカットとは重ねない
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  const seek = SEEKS.find((s) => s.key === e.key);
  if (seek) return { type: "seek", sec: seek.sec };
  const rate = RATE_KEYS.indexOf(e.key);
  return rate >= 0 ? { type: "rate", rate: RATES[rate] } : null;
}

// 再生位置を sec 秒動かした先。曲の範囲に収める
export function seekTarget(currentSec: number, sec: number, durationSec: number): number {
  return Math.min(Math.max(currentSec + sec, 0), durationSec);
}
