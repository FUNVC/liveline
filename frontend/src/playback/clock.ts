// 音声の再生時計を基準に、映像の期待位置とずれの補正量を決める純粋関数

/** 音声出力からライブの位置 posSec が聞こえる時刻（epoch ms）。出力遅延を含む */
export type Anchor = { posSec: number; atEpochMs: number };

export function expectedPos(anchor: Anchor, epochMs: number): number {
  return anchor.posSec + (epochMs - anchor.atEpochMs) / 1000;
}

// これ以上ずれたら、再生速度の微調整では追いつけないのでシークし直す
export const SEEK_THRESHOLD_SEC = 0.1;
// ずれが 1/4 フレーム未満なら補正しない。速度を細かく動かすと、かえって映像が揺れる
const DEADBAND_FRAMES = 0.25;
const MAX_RATE_DELTA = 0.05;

export type Correction = { kind: "seek" } | { kind: "rate"; rate: number };

/** drift は 映像の位置 − 期待位置（秒）。正なら映像が進みすぎている */
export function correct(driftSec: number, frameDurSec: number): Correction {
  if (Math.abs(driftSec) >= SEEK_THRESHOLD_SEC) return { kind: "seek" };
  if (Math.abs(driftSec) < frameDurSec * DEADBAND_FRAMES) return { kind: "rate", rate: 1 };
  const delta = Math.max(-MAX_RATE_DELTA, Math.min(MAX_RATE_DELTA, -driftSec));
  return { kind: "rate", rate: 1 + delta };
}
