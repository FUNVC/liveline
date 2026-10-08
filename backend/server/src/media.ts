// ffprobe と FFmpeg の呼び出し。
// 入力の中身が concat や HLS の形式だと、中に書かれた別のファイルや URL を読みに行くので、どの入力もプロトコルを file に限る。
// 失敗したら、stderr の末尾を入れた MediaError（500）を投げる。利用者の入力が原因の失敗は、呼び出し側で状態コードを決め直す

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { HttpError } from "./errors.ts";

const execFileAsync = promisify(execFile);

const WHITELIST = ["-protocol_whitelist", "file"];

export class MediaError extends HttpError {
  constructor(message: string) {
    super(500, message);
  }
}

async function run(command: "ffprobe" | "ffmpeg", args: string[], maxBuffer?: number): Promise<Buffer> {
  try {
    const { stdout } = await execFileAsync(command, args, { encoding: "buffer", maxBuffer });
    return stdout;
  } catch (e) {
    const err = e as { stderr?: Buffer; message: string };
    throw new MediaError(`${command} が失敗しました: ${(err.stderr?.toString() || err.message).trim().slice(-500)}`);
  }
}

/** file 1 つを読み、stdout を文字列で返す。 */
export async function ffprobe(args: string[], file: string): Promise<string> {
  return (await run("ffprobe", ["-v", "error", ...WHITELIST, ...args, file])).toString();
}

/** 各 -i の前にプロトコルの制限を入れて実行し、stdout を返す。maxBuffer は stdout に出力を受け取るときに広げる。 */
export function ffmpeg(args: string[], maxBuffer?: number): Promise<Buffer> {
  return run("ffmpeg", ["-v", "error", ...args.flatMap((arg) => (arg === "-i" ? [...WHITELIST, arg] : [arg]))], maxBuffer);
}

export async function probeDurationMs(file: string): Promise<number> {
  const stdout = await ffprobe(["-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1"], file);
  const ms = Math.round(Number(stdout.trim()) * 1000);
  if (!(ms > 0)) throw new MediaError("ffprobe で長さを読み取れません");
  return ms;
}

// 最初の音声ストリームのコーデック名。音声ストリームがなければ ""
export async function probeAudioCodec(file: string): Promise<string> {
  return (await ffprobe(["-select_streams", "a:0", "-show_entries", "stream=codec_name", "-of", "default=noprint_wrappers=1:nokey=1"], file)).trim();
}

export type VideoInfo = { width: number; height: number; fps: number; durationMs: number };

// 動画の最初の映像ストリームの寸法とフレームレート。動画として読めなければ null
export async function probeVideo(file: string): Promise<VideoInfo | null> {
  let stdout: string;
  try {
    stdout = await ffprobe(["-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate:format=duration", "-of", "json"], file);
  } catch (e) {
    if (e instanceof MediaError) return null;
    throw e;
  }
  const { streams, format } = JSON.parse(stdout);
  const stream = streams?.[0];
  if (!stream || !format?.duration) return null;
  // r_frame_rate は "30000/1001" の形
  const [num, den] = String(stream.r_frame_rate).split("/").map(Number);
  const fps = num / (den || 1);
  if (!(fps > 0)) return null;
  return {
    width: stream.width,
    height: stream.height,
    fps: Math.round(fps * 1000) / 1000,
    durationMs: Math.round(Number(format.duration) * 1000),
  };
}
