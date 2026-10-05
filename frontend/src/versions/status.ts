import { MOTION_DURATION_TOLERANCE_MS, type LyricVersion, type MotionVersion } from "@textalive/shared";

// 書き出したリリック映像が、いまの曲と食い違っている点。空なら一致している。
// sceneHash は、いまの歌詞とタイミングから作ったもの（確定値がなければ null）
export function lyricMismatches(version: LyricVersion, current: { audioSha256: string | null; sceneHash: string | null }): string[] {
  const reasons: string[] = [];
  if (version.audioSha256 !== current.audioSha256) reasons.push("書き出し後に音源が変わっています");
  if (version.sceneHash !== current.sceneHash) reasons.push("書き出し後に歌詞・タイミングが変わっています");
  return reasons;
}

// モーション映像は曲と同じ尺で作る前提なので、ずれていたら知らせる
export function motionDurationDiffers(version: MotionVersion, audioDurationMs: number): boolean {
  return Math.abs(version.durationMs - audioDurationMs) > MOTION_DURATION_TOLERANCE_MS;
}
