import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { videoPosition } from "../playback/videoRange";
import type { VideoFrame } from "../stage/draw";

// 再生中にこれ以上ずれたらシークし直す。止まっているときは、見ているコマに合わせるので小さくする
const PLAYING_SEEK_SEC = 0.15;
const PAUSED_SEEK_SEC = 0.03;

/**
 * url の動画を、曲の音源（audioRef）の再生・一時停止・位置に合わせて動かす。
 * 動画の位置 = 曲の位置 + offsetSec。範囲外は outside、url がない・読み込めないときは none。
 * 描画する側が毎フレーム frame() を呼んで、いまの映像を取る
 */
export function useSyncedVideo(url: string | null, audioRef: RefObject<HTMLAudioElement | null>, offsetSec: number) {
  const [video] = useState(() => {
    const el = document.createElement("video");
    el.muted = true;
    el.playsInline = true;
    el.preload = "auto";
    return el;
  });
  const failed = useRef(false);

  useEffect(() => {
    failed.current = false;
    if (!url) return;
    video.src = url;
    const onError = () => (failed.current = true);
    video.addEventListener("error", onError);

    let id = 0;
    const tick = () => {
      id = requestAnimationFrame(tick);
      const audio = audioRef.current;
      if (!audio) return;
      const pos = videoPosition(audio.currentTime, offsetSec, video.duration);
      if (pos === null) {
        video.pause();
        // 動画の頭より前では、0 秒目で待つ
        if (audio.currentTime + offsetSec < 0 && video.currentTime !== 0) video.currentTime = 0;
        return;
      }
      if (video.playbackRate !== audio.playbackRate) video.playbackRate = audio.playbackRate;
      const limit = audio.paused ? PAUSED_SEEK_SEC : PLAYING_SEEK_SEC;
      if (!video.seeking && Math.abs(video.currentTime - pos) > limit) video.currentTime = pos;
      if (audio.paused) video.pause();
      else if (video.paused) void video.play().catch(() => {});
    };
    id = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(id);
      video.removeEventListener("error", onError);
      video.pause();
      video.removeAttribute("src");
      video.load();
    };
  }, [url, audioRef, offsetSec, video]);

  const frame = useCallback((): VideoFrame => {
    const audio = audioRef.current;
    if (!url || failed.current) return { kind: "none" };
    // 読み込み前は、フレームがないので黒にする
    if (!audio || video.readyState < 2 || videoPosition(audio.currentTime, offsetSec, video.duration) === null) return { kind: "outside" };
    return { kind: "frame", video };
  }, [url, audioRef, offsetSec, video]);

  return frame;
}
