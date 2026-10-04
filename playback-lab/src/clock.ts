// 音声の再生時計を基準に、映像の期待位置とずれの補正量を決める純粋関数

/** 音声出力から曲の songPosSec が聞こえる時刻（epoch ms）。出力遅延を含む */
export type Anchor = { songPosSec: number; atEpochMs: number };

export function expectedPos(anchor: Anchor, epochMs: number): number {
  return anchor.songPosSec + (epochMs - anchor.atEpochMs) / 1000;
}

// これ以上ずれたら、再生速度の微調整では追いつけないのでシークし直す
export const SEEK_THRESHOLD_SEC = 0.1;
// ずれが 1/4 フレーム未満なら補正しない。速度を細かく動かすと、かえって映像が揺れる
const DEADBAND_FRAMES = 0.25;
const MAX_RATE_DELTA = 0.05;

export type Correction =
  | { kind: "seek"; bySec: number }
  | { kind: "rate"; rate: number };

/** drift は 映像の位置 − 期待位置（秒）。正なら映像が進みすぎている */
export function correct(driftSec: number, frameDurSec: number): Correction {
  if (Math.abs(driftSec) >= SEEK_THRESHOLD_SEC) {
    return { kind: "seek", bySec: -driftSec };
  }
  if (Math.abs(driftSec) < frameDurSec * DEADBAND_FRAMES) {
    return { kind: "rate", rate: 1 };
  }
  const delta = Math.max(-MAX_RATE_DELTA, Math.min(MAX_RATE_DELTA, -driftSec));
  return { kind: "rate", rate: 1 + delta };
}

const BIN_MS = 0.5;
const MAX_MS = 200;

/** 約 1 時間分のフレームでもメモリを使わないよう、ずれの絶対値をヒストグラムで持つ */
export class DriftStats {
  private bins = new Array<number>(Math.ceil(MAX_MS / BIN_MS) + 1).fill(0);
  count = 0;
  maxAbsMs = 0;
  overFrameCount = 0;

  add(driftSec: number, frameDurSec: number): void {
    const abs = Math.abs(driftSec) * 1000;
    this.count++;
    this.maxAbsMs = Math.max(this.maxAbsMs, abs);
    if (abs > frameDurSec * 1000) this.overFrameCount++;
    this.bins[Math.min(this.bins.length - 1, Math.floor(abs / BIN_MS))]++;
  }

  percentileMs(p: number): number {
    if (this.count === 0) return 0;
    const target = Math.ceil(this.count * p);
    let seen = 0;
    for (let i = 0; i < this.bins.length; i++) {
      seen += this.bins[i];
      if (seen >= target) return (i + 1) * BIN_MS;
    }
    return MAX_MS;
  }
}
