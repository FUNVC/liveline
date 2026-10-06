import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { detect } from "./beats.ts";

const RATE = 22050;
const dir = mkdtempSync(path.join(tmpdir(), "textalive-beats-"));

function writeWav(file: string, samples: Float32Array) {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((v, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), i * 2));
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  writeFileSync(file, Buffer.concat([header, data]));
}

/** 拍ごとに短い減衰する音を置いた音源。拍の間に弱い雑音も入れる。実際の拍の時刻を返す。 */
function clickTrack(file: string, bpm: number, seconds: number): number[] {
  // 毎回同じ雑音になるよう、種を固定した乱数にする
  let seed = 12345;
  const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32 - 0.5) * 0.02;
  const wave = Float32Array.from({ length: Math.floor(RATE * seconds) }, random);
  const truth: number[] = [];
  for (let t = 1; t < seconds - 0.2; t += 60 / bpm) {
    truth.push(t);
    for (let i = 0; i < 0.05 * RATE; i++) wave[Math.floor(t * RATE) + i] += Math.sin(2 * Math.PI * 1000 * (i / RATE)) * Math.exp((-i / RATE) * 80);
  }
  writeWav(file, wave);
  return truth;
}

const nearest = (times: number[], t: number) => Math.min(...times.map((x) => Math.abs(x - t)));
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

describe("拍の検出", () => {
  test.each([90, 120, 150])("等間隔の拍を %d BPM どおりに検出し、拍の位置が実際の位置に近い", async (bpm) => {
    const file = path.join(dir, `click-${bpm}.wav`);
    const truth = clickTrack(file, bpm, 30);
    const found = await detect(file);
    expect(Math.abs(found.bpm! - bpm)).toBeLessThan(1.5);
    // 検出した拍のほとんどが、実際の拍の 40ms 以内にある
    expect(mean(found.beats.map((b) => (nearest(truth, b) < 0.04 ? 1 : 0)))).toBeGreaterThan(0.9);
    // 実際の拍のほとんどが、検出されている
    expect(mean(truth.map((t) => (nearest(found.beats, t) < 0.04 ? 1 : 0)))).toBeGreaterThan(0.9);
  });

  test("音がない音源には拍がない", async () => {
    const file = path.join(dir, "silence.wav");
    writeWav(file, new Float32Array(RATE * 10));
    expect((await detect(file)).beats).toEqual([]);
  });

  test("短すぎる音源は拍を検出しない", async () => {
    const file = path.join(dir, "short.wav");
    writeWav(file, new Float32Array(RATE / 4));
    expect(await detect(file)).toEqual({ beats: [], bpm: null });
  });

  test("読み込めない音源は理由つきで失敗する", async () => {
    const file = path.join(dir, "broken.wav");
    writeFileSync(file, "not audio");
    await expect(detect(file)).rejects.toThrow("音源を読み込めません");
  });

  test.each([90, 120, 150])("BPM を渡すと、%d BPM の等間隔で、実際の拍の位置に合う", async (bpm) => {
    const file = path.join(dir, `click-${bpm}.wav`);
    const truth = clickTrack(file, bpm, 30);
    const found = await detect(file, bpm);
    expect(found.bpm).toBe(bpm);
    const gaps = found.beats.slice(1).map((b, i) => b - found.beats[i]);
    expect(Math.abs(mean(gaps) - 60 / bpm)).toBeLessThan(0.002);
    // 実際の拍のすべてが、検出した拍の 25ms 以内にある
    expect(Math.max(...truth.map((t) => nearest(found.beats, t)))).toBeLessThan(0.025);
  });

  test("BPM を渡せば、倍や半分のテンポとは取り違えない", async () => {
    const file = path.join(dir, "click-75.wav");
    clickTrack(file, 75, 30);
    const { beats } = await detect(file, 75);
    const gaps = beats.slice(1).map((b, i) => b - beats[i]);
    // 自動だと 150 BPM と取り違えることがあるテンポでも、指定どおりの間隔になる
    expect(Math.abs(mean(gaps) - 0.8)).toBeLessThan(0.002);
  });
});
