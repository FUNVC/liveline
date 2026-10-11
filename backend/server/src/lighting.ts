// 照明の演出データ（LightingData）の検査。保存した JSON を再生側がそのまま信じて使うので、登録のときに形を確かめる。

import { CELLS_PER_BEAT, DIRECTIONS, ENVELOPES, LIGHTING_SCHEMA_VERSION, MOVING_MOTIONS, PALETTES, SELECTS, type Effect, type LightingData, type MovingEffect } from "@liveline/shared";
import { HttpError } from "./errors.ts";
import { SHA256 } from "./records.ts";

const MAX_BEATS_PER_BAR = 16;
const MIN_BPM = 30;
const MAX_BPM = 300;

const bad = (reason: string) => new HttpError(422, `演出データが不正です: ${reason}`);

const isInt = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

const isRgb = (v: unknown): v is Effect["color"] => Array.isArray(v) && v.length === 3 && v.every((c) => isInt(c, 0, 255));

function parseEffect(value: any): Effect {
  const { envelope, select, direction, palette, speed, color, color2, colorRhythm, pulseOn, pulseSpeed, brightness } = value ?? {};
  if (!(ENVELOPES as readonly string[]).includes(envelope)) throw bad("明るさの変わり方が不正です");
  if (!(SELECTS as readonly string[]).includes(select)) throw bad("ライトの選ばれ方が不正です");
  if (!(DIRECTIONS as readonly string[]).includes(direction)) throw bad("向きが不正です");
  if (!(PALETTES as readonly string[]).includes(palette)) throw bad("色の付け方が不正です");
  if (typeof speed !== "number" || !(speed >= 0) || !Number.isFinite(speed)) throw bad("速さが不正です");
  if (!isRgb(color) || !isRgb(color2)) throw bad("色が不正です");
  if (typeof colorRhythm !== "number" || !(colorRhythm >= 0) || !Number.isFinite(colorRhythm)) throw bad("色切り替えリズムが不正です");
  if (typeof pulseOn !== "boolean") throw bad("追加パルスのオン・オフが不正です");
  if (typeof pulseSpeed !== "number" || !(pulseSpeed >= 0) || !Number.isFinite(pulseSpeed)) throw bad("追加パルスの速さが不正です");
  if (typeof brightness !== "number" || !(brightness >= 0 && brightness <= 1)) throw bad("明るさが不正です");
  return { envelope, select, direction, palette, speed, color, color2, colorRhythm, pulseOn, pulseSpeed, brightness };
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function parseMovingEffect(value: any): MovingEffect {
  const { motion, pan, tilt, range } = value ?? {};
  if (!(MOVING_MOTIONS as readonly string[]).includes(motion)) throw bad("動かし方が不正です");
  if (!isNum(pan) || !isNum(tilt) || !isNum(range)) throw bad("pan・tilt・振れ幅が不正です");
  return { ...parseEffect(value), motion, pan, tilt, range };
}

/** 余計な項目は捨てて、LightingData の項目だけを返す */
export function parseLightingData(value: any): LightingData {
  if (value?.schemaVersion !== LIGHTING_SCHEMA_VERSION) throw bad("schemaVersion が合いません");
  const { audioSha256, bpm, beats, beatsPerBar, firstBarBeat, lanes } = value;
  if (typeof audioSha256 !== "string" || !SHA256.test(audioSha256)) throw bad("audioSha256 が必要です");
  if (bpm !== null && !(typeof bpm === "number" && bpm >= MIN_BPM && bpm <= MAX_BPM)) throw bad("bpm が不正です");
  if (!Array.isArray(beats) || !beats.every((t, i) => typeof t === "number" && t >= 0 && Number.isFinite(t) && (i === 0 || t > beats[i - 1]))) {
    throw bad("beats は 0 以上の昇順の数値にしてください");
  }
  if (!isInt(beatsPerBar, 1, MAX_BEATS_PER_BAR)) throw bad("beatsPerBar が不正です");
  if (!isInt(firstBarBeat, 0, Math.max(0, beats.length - 1))) throw bad("firstBarBeat が範囲外です");
  const lane = <E>(group: keyof LightingData["lanes"], parse: (v: any) => E) => {
    const steps = lanes?.[group];
    if (!Array.isArray(steps) || steps.length !== beats.length * CELLS_PER_BEAT) throw bad(`${group} は beats の ${CELLS_PER_BEAT} 倍の長さにしてください`);
    return steps.map((s) => (s === null ? null : parse(s)));
  };
  return {
    schemaVersion: LIGHTING_SCHEMA_VERSION,
    audioSha256,
    bpm,
    beats,
    beatsPerBar,
    firstBarBeat,
    lanes: { parLight: lane("parLight", parseEffect), panelFx: lane("panelFx", parseEffect), starLed: lane("starLed", parseEffect), movingLed: lane("movingLed", parseMovingEffect) },
  };
}
