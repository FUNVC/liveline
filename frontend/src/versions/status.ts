import { MOTION_DURATION_TOLERANCE_MS, type LyricVersion, type MotionVersion } from "@liveline/shared";

// 書き出したリリック映像が、いまの曲と食い違っている点。空なら一致している。
// 外から取り込んだ動画は歌詞から作ったものではないので、食い違いは調べない。
// sceneHash は、いまの歌詞とタイミングから作ったもの（確定値がなければ null）
export function lyricMismatches(version: LyricVersion, current: { audioSha256: string | null; sceneHash: string | null }): string[] {
  if (version.source === "import") return [];
  const reasons: string[] = [];
  if (version.audioSha256 !== current.audioSha256) reasons.push("書き出し後に音源が変わっています");
  if (version.sceneHash !== current.sceneHash) reasons.push("書き出し後に歌詞・タイミングが変わっています");
  return reasons;
}

// モーション映像は曲と同じ尺で作る前提なので、ずれていたら知らせる。
// 動画の位置 = 曲の位置 + オフセットなので、曲の尺と比べるのは、動画の尺からオフセットを引いたもの
export function motionDurationDiffers(version: MotionVersion, audioDurationMs: number, offsetMs: number): boolean {
  return Math.abs(version.durationMs - offsetMs - audioDurationMs) > MOTION_DURATION_TOLERANCE_MS;
}
