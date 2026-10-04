import { correct, DriftStats, expectedPos, type Anchor } from "./clock";
import { CHANNEL_NAME, nowEpochMs, type Message, type Role } from "./protocol";

const params = new URLSearchParams(location.search);
const role = params.get("role") as Role;
const video = document.querySelector("video")!;
video.src = params.get("src")!;
video.muted = true;

// 開始位置のシークと play() に時間がかかる分、少し先を狙う。残りのずれは補正ループが詰める
const START_LEAD_SEC = 0.2;
// 開始・シーク直後は追従途中なので、統計に入れない
const SETTLE_MS = 2000;

const channel = new BroadcastChannel(CHANNEL_NAME);
let anchor: Anchor | null = null;
let stats = new DriftStats();
let seekCount = 0;
let settleUntil = 0;
let frameDurSec = 1 / 30;
let lastMediaTime: number | null = null;

function seekTo(sec: number): Promise<void> {
  settleUntil = performance.now() + SETTLE_MS;
  lastMediaTime = null;
  return new Promise((resolve) => {
    video.addEventListener("seeked", () => resolve(), { once: true });
    video.currentTime = sec;
  });
}

async function start(next: Anchor) {
  anchor = next;
  await seekTo(expectedPos(next, nowEpochMs()) + START_LEAD_SEC);
  // 待っている間に別の操作が来ていたら何もしない
  if (anchor !== next) return;
  await video.play();
}

function onFrame(_now: number, meta: VideoFrameCallbackMetadata) {
  video.requestVideoFrameCallback(onFrame);
  if (!anchor) return;

  if (lastMediaTime !== null) {
    const step = meta.mediaTime - lastMediaTime;
    // 映像のフレーム間隔は、連続したコールバックの mediaTime の差のうち最小のもの
    if (step > 0.001 && step < frameDurSec * 1.5) frameDurSec = step;
  }
  lastMediaTime = meta.mediaTime;

  const displayEpoch = performance.timeOrigin + meta.expectedDisplayTime;
  const drift = meta.mediaTime - expectedPos(anchor, displayEpoch);
  if (performance.now() >= settleUntil) stats.add(drift, frameDurSec);

  const c = correct(drift, frameDurSec);
  if (c.kind === "seek") {
    seekCount++;
    void seekTo(video.currentTime + c.bySec + START_LEAD_SEC);
  } else {
    video.playbackRate = c.rate;
  }
}
video.requestVideoFrameCallback(onFrame);

channel.onmessage = (e: MessageEvent<Message>) => {
  const msg = e.data;
  if (msg.type === "reset") {
    stats = new DriftStats();
    seekCount = 0;
    return;
  }
  if (msg.type !== "transport") return;
  if (msg.playing) {
    void start(msg.anchor);
  } else {
    anchor = null;
    video.pause();
    video.playbackRate = 1;
    void seekTo(msg.songPosSec);
  }
};

setInterval(() => {
  const q = video.getVideoPlaybackQuality();
  channel.postMessage({
    type: "stats",
    role,
    frameDurMs: frameDurSec * 1000,
    count: stats.count,
    maxAbsMs: stats.maxAbsMs,
    p95AbsMs: stats.percentileMs(0.95),
    overFrameCount: stats.overFrameCount,
    seekCount,
    droppedFrames: q.droppedVideoFrames,
    totalFrames: q.totalVideoFrames,
    rate: video.playbackRate,
  } satisfies Message);
}, 1000);

document.body.addEventListener("click", () => void document.body.requestFullscreen());
