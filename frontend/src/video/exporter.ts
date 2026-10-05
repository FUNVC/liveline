// 映像の書き出し。時刻を固定してフレームを順に描き、WebCodecs で H.264 にエンコードし、
// 一定の長さ（セグメント）ごとに MP4 にまとめてバックエンドへ送る。連結と音声の結合はバックエンドが行う。
import { ArrayBufferTarget, Muxer } from "mp4-muxer";
import type { LyricVersion } from "@textalive/shared";
import { api, type Project } from "../shared/api";
import { videoSize, type VideoSettings } from "../shared/presets";
import { sceneHash, sha256 } from "./hash";
import { LyricRenderer } from "./renderer";
import type { Scene } from "./scene";

const SEGMENT_SEC = 10;
// 途中からシークしやすいよう、セグメントの中でもこの間隔でキーフレームを入れる
const KEYFRAME_SEC = 2;
// 1 ピクセル・1 フレームあたりのビット数
const BITS_PER_PIXEL = 0.12;
// High プロファイルのレベル。5.1 → 4.2 → 4.0 の順に、エンコーダーが受け付けるものを使う
const CODECS = ["avc1.640033", "avc1.64002A", "avc1.640028"];
// エンコーダーに溜めるフレーム数の上限。描画がエンコードより速いとメモリを使い切るため
const MAX_QUEUE = 8;

export type ExportProgress = { segment: number; segments: number; resumed: number };

async function supportedConfig(width: number, height: number, fps: number): Promise<VideoEncoderConfig> {
  for (const codec of CODECS) {
    const config: VideoEncoderConfig = {
      codec,
      width,
      height,
      framerate: fps,
      bitrate: Math.round(width * height * fps * BITS_PER_PIXEL),
      hardwareAcceleration: "prefer-hardware",
      latencyMode: "quality",
      avc: { format: "avc" },
    };
    if ((await VideoEncoder.isConfigSupported(config)).supported) return config;
  }
  throw new Error("この解像度・フレームレートの H.264 エンコードに対応していません");
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

async function encodeSegment(
  renderer: LyricRenderer,
  config: VideoEncoderConfig,
  fps: number,
  startFrame: number,
  endFrame: number,
  signal: AbortSignal,
): Promise<ArrayBuffer> {
  const target = new ArrayBufferTarget();
  // mp4-muxer は先頭のタイムスタンプが 0 でないと空のファイルになるので、時刻はセグメントごとに 0 から振り直す。
  // セグメント同士の連続した時刻への付け直しは、バックエンドの FFmpeg の連結が行う
  const muxer = new Muxer({
    target,
    video: { codec: "avc", width: config.width, height: config.height, frameRate: fps },
    fastStart: "fragmented",
  });
  let failure: unknown = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => {
      failure = e;
    },
  });
  encoder.configure(config);
  const keyInterval = fps * KEYFRAME_SEC;
  try {
    for (let f = startFrame; f < endFrame; f++) {
      if (signal.aborted) throw new DOMException("取り消しました", "AbortError");
      if (failure) throw failure;
      while (encoder.encodeQueueSize > MAX_QUEUE) await tick();
      renderer.render((f * 1000) / fps);
      // 描画した直後の同じタスクの中でフレームを取る（あとだと WebGL のバッファが消えていることがある）
      const frame = new VideoFrame(renderer.canvas, {
        timestamp: Math.round(((f - startFrame) * 1e6) / fps),
        duration: Math.round(1e6 / fps),
      });
      encoder.encode(frame, { keyFrame: (f - startFrame) % keyInterval === 0 });
      frame.close();
      if (f % 15 === 0) await tick();
    }
    await encoder.flush();
    if (failure) throw failure;
    muxer.finalize();
    return target.buffer;
  } finally {
    if (encoder.state !== "closed") encoder.close();
  }
}

export type ExportResult = {
  // 完成した動画をダウンロードできる URL
  url: string;
  // 書き出しの結果を登録したリリック映像のバージョン。同じ内容がすでに登録済みなら created は false
  version: LyricVersion;
  created: boolean;
};

// 書き出しを行い、結果を project の曲の新しいリリック映像バージョンとして登録する。
// 描画内容が同じ書き出しをやり直すと、送信済みのセグメントは再利用して続きから再開する
export async function exportVideo(opts: {
  liveId: string;
  project: Project;
  scene: Scene;
  settings: VideoSettings;
  signal: AbortSignal;
  onProgress: (progress: ExportProgress) => void;
}): Promise<ExportResult> {
  const { liveId, project, scene, settings, signal, onProgress } = opts;
  if (typeof VideoEncoder === "undefined") throw new Error("WebCodecs が使えません。Chrome で開いてください");
  const { width, height } = videoSize(settings.aspect, settings.resolution);
  const { fps } = settings;
  const durationMs = project.audio!.durationMs;
  const totalFrames = Math.ceil((durationMs * fps) / 1000);
  const segmentFrames = fps * SEGMENT_SEC;
  const segments = Math.ceil(totalFrames / segmentFrames);

  const signature = await sha256(JSON.stringify({ scene, settings, durationMs, audio: project.audio!.sha256 }));
  const existing = await api.exportStatus(liveId, project.id, signature);
  const register = async (): Promise<ExportResult> => ({
    url: api.exportVideoUrl(liveId, project.id, signature),
    ...(await api.registerLyricVersion(liveId, project.id, signature, await sceneHash(scene))),
  });
  if (existing.done) return register();

  const have = new Set(existing.segments);
  const config = await supportedConfig(width, height, fps);
  const renderer = await LyricRenderer.create(scene, settings);
  try {
    for (let s = 0; s < segments; s++) {
      onProgress({ segment: s, segments, resumed: have.size });
      if (have.has(s)) continue;
      const bytes = await encodeSegment(
        renderer,
        config,
        fps,
        s * segmentFrames,
        Math.min((s + 1) * segmentFrames, totalFrames),
        signal,
      );
      await api.putSegment(liveId, project.id, signature, s, bytes);
    }
    onProgress({ segment: segments, segments, resumed: have.size });
    await api.finishExport(liveId, project.id, signature, segments, durationMs);
    return register();
  } finally {
    renderer.destroy();
  }
}
