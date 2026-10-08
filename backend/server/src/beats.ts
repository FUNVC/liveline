// 音源から拍（ビート）の時刻を検出する。時刻はすべて秒。
//
// 立ち上がりの強さ（スペクトルフラックス）から、自己相関でテンポを求め、動的計画法で拍を並べる（Ellis 2007）。
// BPM が分かっているときは、テンポを求めず、立ち上がりに最も合う位置から等間隔に拍を並べる。
// 拍子や小節の頭は求めない。小節の頭は、画面で手で決める。

import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { Hono } from "hono";
import { HttpError } from "./errors.ts";
import type { Storage } from "./storage.ts";

const execFileAsync = promisify(execFile);

const RATE = 22050;
const FRAME = 1024;
const HOP = 256;
// テンポの探索範囲と、事前分布の中心（BPM）。事前分布は、倍・半分のテンポと取り違えるのを減らす
const MIN_BPM = 60;
const MAX_BPM = 200;
const PRIOR_BPM = 120;
// 拍の間隔が、求めたテンポの間隔からずれることへの罰の強さ。大きいほど、等間隔に近い並びを選ぶ
const TIGHTNESS = 100;
// BPM を渡したときの、拍の位置を探す細かさ（秒）と、立ち上がりの強さの山が音の立ち上がりより前にずれる量（秒）。
// 窓の端で音を拾い始めるので、山は実際の立ち上がりより少し前に出る
const GRID_STEP = 0.002;
const ONSET_LAG = -0.032;
// これより短い音源は、テンポを求められないので拍を検出しない（秒）
const MIN_SECONDS = 4;
// 立ち上がりの強さから引く局所平均の幅（約 0.5 秒）
const LOCAL_WIDTH = 43;

export type BeatResult = { beats: number[]; bpm: number | null };

/** ffmpeg で、モノラルの float32 にする。 */
export async function load(audio: string): Promise<Float32Array> {
  let stdout: Buffer;
  try {
    ({ stdout } = await execFileAsync("ffmpeg", ["-v", "error", "-i", audio, "-ac", "1", "-ar", String(RATE), "-f", "f32le", "-"], {
      encoding: "buffer",
      // 1 時間の音源でも約 300MB。既定の 1MB では足りない
      maxBuffer: 1024 ** 3,
    }));
  } catch (e) {
    const err = e as { stderr?: Buffer; message: string };
    throw new HttpError(422, `音源を読み込めません: ${(err.stderr?.toString() || err.message).trim()}`);
  }
  // Buffer の先頭が 4 バイトに揃っているとは限らないので、コピーしてから float32 として読む
  const bytes = stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + stdout.length - (stdout.length % 4));
  return new Float32Array(bytes);
}

/** 基数 2 の FFT（その場で計算）。長さは 2 のべき乗。 */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    const wr = Math.cos(angle);
    const wi = Math.sin(angle);
    for (let start = 0; start < n; start += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = start + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        [cr, ci] = [cr * wr - ci * wi, cr * wi + ci * wr];
      }
    }
  }
}

const nextPow2 = (n: number) => 2 ** Math.ceil(Math.log2(n));

/** 同じ長さで、両端を 0 とみなして畳み込む（numpy の convolve(mode="same") と同じ）。kernel の長さは奇数。 */
function convolveSame(x: ArrayLike<number>, kernel: number[]): Float64Array {
  const half = (kernel.length - 1) / 2;
  const out = new Float64Array(x.length);
  for (let i = 0; i < x.length; i++) {
    let sum = 0;
    for (let k = 0; k < kernel.length; k++) {
      const j = i + half - k;
      if (j >= 0 && j < x.length) sum += x[j] * kernel[k];
    }
    out[i] = sum;
  }
  return out;
}

/** フレームごとの立ち上がりの強さ。周りより目立つ増え方だけを残し、標準偏差で割る。 */
export function onsetStrength(mono: Float32Array): Float64Array {
  const frames = Math.floor((mono.length - FRAME) / HOP) + 1;
  const window = Float64Array.from({ length: FRAME }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FRAME - 1)));
  const bins = FRAME / 2 + 1;
  const flux = new Float64Array(frames);
  const re = new Float64Array(FRAME);
  const im = new Float64Array(FRAME);
  // 直前のフレームのスペクトル。全フレーム分は持たず、差を取る 2 フレーム分だけ持つ（メモリを抑えるため）
  let previous = new Float64Array(bins);
  let current = new Float64Array(bins);
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < FRAME; i++) {
      re[i] = mono[f * HOP + i] * window[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < bins; k++) current[k] = Math.log1p(Math.hypot(re[k], im[k]) * 50);
    if (f > 0) {
      let sum = 0;
      for (let k = 0; k < bins; k++) sum += Math.max(current[k] - previous[k], 0);
      flux[f] = sum;
    }
    [previous, current] = [current, previous];
  }
  // 約 0.5 秒の局所平均を引いて、音量の大きい区間に偏らないようにする
  const local = convolveSame(flux, new Array(LOCAL_WIDTH).fill(1 / LOCAL_WIDTH));
  const env = flux.map((v, i) => Math.max(v - local[i], 0));
  const mean = env.reduce((a, b) => a + b, 0) / env.length;
  const std = Math.sqrt(env.reduce((a, b) => a + (b - mean) ** 2, 0) / env.length);
  return env.map((v) => v / (std + 1e-9));
}

/** 拍の間隔（フレーム数）。自己相関が大きく、事前分布に近いテンポを選ぶ。 */
export function beatPeriod(env: Float64Array): number {
  const n = env.length;
  const size = nextPow2(2 * n);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  re.set(env);
  fft(re, im);
  // パワースペクトルを逆変換すると自己相関になる。パワースペクトルは実数で対称なので、同じ順方向の FFT で足りる
  for (let i = 0; i < size; i++) {
    re[i] = re[i] ** 2 + im[i] ** 2;
    im[i] = 0;
  }
  fft(re, im);
  // 拍の間隔がフレーム数の整数にならないと、山が隣のフレームに割れる。割れても倍のテンポに負けないよう、ならしておく
  const autocorr = convolveSame(re.subarray(0, n), [0.25, 0.5, 0.25]);
  let best = 1;
  let bestScore = -Infinity;
  for (let lag = 1; lag < n; lag++) {
    const bpm = (60 * RATE) / HOP / lag;
    if (bpm < MIN_BPM || bpm > MAX_BPM) continue;
    const prior = Math.exp(-0.5 * Math.log2(bpm / PRIOR_BPM) ** 2);
    const score = autocorr[lag] * prior;
    if (score > bestScore) {
      best = lag;
      bestScore = score;
    }
  }
  return best;
}

// 0.5 は偶数に丸める（numpy の round と同じ）。拍の間隔が奇数フレームのとき、探す幅が numpy 版とずれないようにする
function roundHalfEven(x: number): number {
  const floor = Math.floor(x);
  const diff = x - floor;
  if (diff !== 0.5) return Math.round(x);
  return floor % 2 === 0 ? floor : floor + 1;
}

/** 立ち上がりが強く、間隔がテンポに近い並びを、動的計画法で選ぶ。拍のフレーム番号を返す。 */
export function track(env: Float64Array, period: number): number[] {
  const n = env.length;
  const minTau = Math.max(1, roundHalfEven(period / 2));
  const maxTau = roundHalfEven(period * 2);
  const penalty = Array.from({ length: maxTau - minTau + 1 }, (_, i) => -TIGHTNESS * Math.log((minTau + i) / period) ** 2);
  const score = Float64Array.from(env);
  const previous = new Int32Array(n).fill(-1);
  for (let t = 0; t < n; t++) {
    let best = -Infinity;
    let bestFrom = -1;
    for (let tau = minTau; tau <= maxTau && tau <= t; tau++) {
      const candidate = score[t - tau] + penalty[tau - minTau];
      if (candidate > best) {
        best = candidate;
        bestFrom = t - tau;
      }
    }
    if (bestFrom >= 0 && best > 0) {
      score[t] += best;
      previous[t] = bestFrom;
    }
  }
  // 曲の終わりに近い、最も良い並びの終点から戻る
  const tail = Math.max(0, n - Math.trunc(period * 2));
  let end = tail;
  for (let t = tail; t < n; t++) if (score[t] > score[end]) end = t;
  const frames: number[] = [];
  while (end >= 0) {
    frames.push(end);
    end = previous[end];
  }
  return frames.reverse();
}

/** 時刻 x（フレーム間隔 frameSec で並んだ env）の値を、線形に補間する。範囲の前は先頭の値、後ろは 0。 */
function interpolate(env: Float64Array, frameSec: number, x: number): number {
  const pos = x / frameSec;
  if (pos <= 0) return env[0];
  if (pos > env.length - 1) return 0;
  const i = Math.floor(pos);
  if (i === env.length - 1) return env[i];
  return env[i] + (env[i + 1] - env[i]) * (pos - i);
}

/** BPM から決まる等間隔の拍のうち、立ち上がりの強さの合計が最も大きくなる位置を選んで、曲の最後まで並べる。 */
export function grid(env: Float64Array, bpm: number, duration: number): number[] {
  const period = 60 / bpm;
  const frameSec = HOP / RATE;
  let start = 0;
  let bestScore = -Infinity;
  // 山の位置を、実際の立ち上がりの位置に直して合わせる
  for (let i = 0; i * GRID_STEP < period; i++) {
    const offset = i * GRID_STEP;
    let sum = 0;
    for (let k = 0; offset + ONSET_LAG + k * period < duration; k++) sum += interpolate(env, frameSec, offset + ONSET_LAG + k * period);
    if (sum > bestScore) {
      bestScore = sum;
      start = offset;
    }
  }
  const beats: number[] = [];
  for (let k = 0; start + k * period < duration; k++) beats.push(round3(start + k * period));
  return beats;
}

const round3 = (x: number) => Math.round(x * 1000) / 1000;

/** 拍が見つからなければ beats は空。bpm を渡すと、そのテンポの等間隔の拍にする。 */
export async function detect(audio: string, bpm: number | null = null): Promise<BeatResult> {
  const mono = await load(audio);
  if (mono.length < RATE * MIN_SECONDS) return { beats: [], bpm: null };
  const env = onsetStrength(mono);
  if (bpm !== null) return { beats: grid(env, bpm, mono.length / RATE), bpm };
  const frames = track(env, beatPeriod(env));
  if (frames.length < 2) return { beats: [], bpm: null };
  const beats = frames.map((f) => round3((f * HOP) / RATE));
  // 拍の間隔はフレーム単位でそろうので、中央値ではなく全体の平均で求める
  return { beats, bpm: Math.round((600 * (beats.length - 1)) / (beats[beats.length - 1] - beats[0])) / 10 };
}

export function beatsRoutes(storage: Storage) {
  const app = new Hono();

  // 数秒で終わるので、ジョブにせず結果をそのまま返す
  app.post("/api/lives/:liveId/songs/:songId/beats", async (c) => {
    const { liveId, songId } = c.req.param();
    const project = await storage.readProject(liveId, songId);
    if (!project.audio) throw new HttpError(409, "音源を取り込んでから実行してください");
    const body = await c.req.json().catch(() => null);
    const bpm = body?.bpm ?? null;
    if (bpm !== null && !(typeof bpm === "number" && bpm >= 30 && bpm <= 300)) throw new HttpError(422, "bpm は 30〜300 の数値にしてください");
    return c.json(await detect(path.join(storage.songDir(liveId, songId), project.audio.path), bpm));
  });

  return app;
}
