// 波形表示用に、bucketMs ごとの最大振幅（全チャンネルの絶対値の最大）を求める
export function computePeaks(
  channels: Float32Array[],
  sampleRate: number,
  bucketMs: number,
): Float32Array {
  const length = channels[0]?.length ?? 0;
  const perBucket = (sampleRate * bucketMs) / 1000;
  const peaks = new Float32Array(Math.ceil(length / perBucket));
  for (let b = 0; b < peaks.length; b++) {
    const to = Math.min(length, Math.floor((b + 1) * perBucket));
    let max = 0;
    for (const ch of channels) {
      for (let i = Math.floor(b * perBucket); i < to; i++) max = Math.max(max, Math.abs(ch[i]));
    }
    peaks[b] = max;
  }
  return peaks;
}

export const PEAK_BUCKET_MS = 10;

export async function loadPeaks(audioUrl: string): Promise<Float32Array> {
  const res = await fetch(audioUrl);
  if (!res.ok) throw new Error(`音源の取得に失敗しました: ${res.status}`);
  const ctx = new AudioContext();
  try {
    const buffer = await ctx.decodeAudioData(await res.arrayBuffer());
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
    return computePeaks(channels, buffer.sampleRate, PEAK_BUCKET_MS);
  } finally {
    ctx.close();
  }
}
