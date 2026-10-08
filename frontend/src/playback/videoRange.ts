import type { VideoFrame } from "../stage/draw";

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

// HTMLMediaElement.HAVE_CURRENT_DATA。表示できるフレームがある
const HAVE_CURRENT_DATA = 2;

/**
 * 画面に描く映像。範囲外や、フレームがまだない（読み込み前）ときは outside。
 * 出力画面と操作画面のプレビューが、同じ規則で映像を決めるために共用する
 */
export function videoFrame(video: Pick<HTMLVideoElement, "readyState" | "duration">, songSec: number, offsetSec: number): VideoFrame {
  if (video.readyState < HAVE_CURRENT_DATA || videoPosition(songSec, offsetSec, video.duration) === null) return { kind: "outside" };
  return { kind: "frame", video: video as HTMLVideoElement };
}
