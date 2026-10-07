// 開始オフセットを足した動画の位置と、動画の範囲内かの判断。動画の位置 = 曲の位置 + オフセット

/**
 * 動画の位置（秒）。動画の頭より前か、終わり以降なら範囲外で null。
 * durationSec が分からない（読み込み前）間は、終わりの判断をしない
 */
export function videoPosition(songSec: number, offsetSec: number, durationSec: number): number | null {
  const sec = songSec + offsetSec;
  if (sec < 0) return null;
  if (Number.isFinite(durationSec) && sec >= durationSec) return null;
  return sec;
}
