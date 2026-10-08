// Web Audio でセットリストの音源を 1 本の時間軸に並べて鳴らす。
// 曲は AudioContext の時刻で隙間なく予約するので、曲間に待ち時間もずれも入らない。
// 全曲を一度に読み込むとメモリを食うので、鳴らしている曲と次の曲だけを持つ。

import { errorMessage } from "../shared/format";
import type { Anchor } from "./clock";
import type { AudioDriver } from "./session";
import { BEEP_SEC, SYNC_BEATS } from "./syncTest";
import { songIndexAt, type Plan } from "./timeline";

// 映像出力がシークして再生を始めるまでの余裕
const START_LEAD_SEC = 0.5;
const METER_FFT = 1024;
// 先の曲の音源を読み込むときの試行回数と間隔
const LOAD_ATTEMPTS = 3;
const RETRY_INTERVAL_MS = 2000;

type SinkContext = AudioContext & { setSinkId?: (id: string) => Promise<void> };

export type AudioPlayer = AudioDriver & {
  setDevice(deviceId: string | null): Promise<void>;
  /** 同期確認用の音を鳴らし、テスト開始（位置 0）が聞こえる時刻を返す */
  startSyncTest(): Promise<Anchor>;
  /** いま出力している音の左右のピーク（0〜1）。鳴っていなければ 0 */
  levels(): [number, number];
};

export function createAudioPlayer(getPlan: () => Plan, onError: (reason: string) => void): AudioPlayer {
  let ctx: SinkContext | null = null;
  // 音源はすべてここへつなぐ。出力先と、レベル表示用の解析へ分ける（モノラルの音源も左右に出る）
  let bus: GainNode | null = null;
  const meters: AnalyserNode[] = [];
  const meterBuffer = new Float32Array(METER_FFT);
  let deviceId: string | null = null;
  // stop や新しい start で増やす。古い準備が終わったあとに、鳴らしてしまわないため
  let generation = 0;
  let sources: AudioScheduledSourceNode[] = [];
  let sounding = false;
  const buffers = new Map<number, Promise<AudioBuffer>>();

  async function context(): Promise<SinkContext> {
    if (!ctx) {
      ctx = new AudioContext();
      bus = ctx.createGain();
      bus.channelCount = 2;
      bus.channelCountMode = "explicit";
      bus.connect(ctx.destination);
      const splitter = ctx.createChannelSplitter(2);
      bus.connect(splitter);
      for (const channel of [0, 1]) {
        const analyser = ctx.createAnalyser();
        analyser.fftSize = METER_FFT;
        splitter.connect(analyser, channel);
        meters.push(analyser);
      }
      ctx.onstatechange = () => {
        if (sounding && ctx?.state !== "running") onError("音声出力が止まりました");
      };
    }
    if (deviceId && ctx.setSinkId) await ctx.setSinkId(deviceId);
    await ctx.resume();
    return ctx;
  }

  // when に出力から聞こえるはずの時刻（epoch ms）
  function audibleAt(c: AudioContext, when: number, posSec: number): Anchor {
    const ts = c.getOutputTimestamp();
    const perfAtWhen = ts.performanceTime! + (when - ts.contextTime!) * 1000;
    return { posSec, atEpochMs: performance.timeOrigin + perfAtWhen };
  }

  function stopSources() {
    generation++;
    sounding = false;
    for (const source of sources.splice(0)) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // まだ始まっていない予約を止めるときに投げることがある。止まっていればよい
      }
      source.disconnect();
    }
    buffers.clear();
  }

  function load(c: AudioContext, index: number): Promise<AudioBuffer> {
    let buffer = buffers.get(index);
    if (!buffer) {
      const { audioUrl, name } = getPlan().songs[index];
      buffer = fetch(audioUrl)
        .then((res) => {
          if (!res.ok) throw new Error(`音源を取得できません（${name}、${res.status}）`);
          return res.arrayBuffer();
        })
        .then((bytes) => c.decodeAudioData(bytes))
        .catch((e) => {
          throw new Error(`音源を読み込めません（${name}）: ${errorMessage(e)}`);
        });
      buffers.set(index, buffer);
    }
    return buffer;
  }

  // index の曲を、ライブの位置 fromSec が originWhen に鳴る前提の時刻に予約する。
  // 予約した曲が終わった時点（次の曲が始まる時点）で、2 曲先を読み込んで予約する
  async function schedule(c: AudioContext, index: number, fromSec: number, endSec: number, originWhen: number, gen: number, first: boolean) {
    const songs = getPlan().songs;
    const song = songs[index];
    const buffer = await load(c, index);
    if (gen !== generation) return;
    const songWhen = originWhen + (song.startSec - fromSec);
    if (!first && songWhen < c.currentTime) throw new Error(`音源の準備が曲の開始に間に合いませんでした（${song.name}）`);
    const source = c.createBufferSource();
    source.buffer = buffer;
    source.connect(bus!);
    source.start(Math.max(songWhen, originWhen), Math.max(0, fromSec - song.startSec));
    // 音源が尺より長くても、次の曲に重ならないよう曲の長さで打ち切る
    source.stop(songWhen + song.durationSec);
    sources.push(source);
    for (const old of [...buffers.keys()]) if (old < index) buffers.delete(old);

    const hasAfter = (i: number) => i < songs.length && songs[i].startSec < endSec;
    source.onended = () => {
      if (gen !== generation || !hasAfter(index + 2)) return;
      void scheduleAhead(c, index + 2, fromSec, endSec, originWhen, gen);
    };
    if (first && hasAfter(index + 1)) await schedule(c, index + 1, fromSec, endSec, originWhen, gen, false);
  }

  // 曲が始まる前に、先の曲を読み込んで予約する。事前チェックを通っているので、ここでの失敗はほとんどが一時的なもの。
  // 間隔をあけて読み込み直し、それでも読み込めなければ、その曲の開始時刻で止める（鳴っている曲は最後まで鳴らす）
  async function scheduleAhead(c: AudioContext, index: number, fromSec: number, endSec: number, originWhen: number, gen: number) {
    for (let attempt = 1; ; attempt++) {
      try {
        await schedule(c, index, fromSec, endSec, originWhen, gen, false);
        return;
      } catch (e) {
        buffers.delete(index);
        if (gen !== generation) return;
        if (attempt < LOAD_ATTEMPTS) {
          await new Promise((resolve) => setTimeout(resolve, RETRY_INTERVAL_MS));
          if (gen !== generation) return;
          continue;
        }
        const songWhen = originWhen + (getPlan().songs[index].startSec - fromSec);
        setTimeout(() => gen === generation && onError(errorMessage(e)), Math.max(0, (songWhen - c.currentTime) * 1000));
        return;
      }
    }
  }

  return {
    async start(fromSec, endSec) {
      stopSources();
      const gen = generation;
      try {
        const c = await context();
        const first = songIndexAt(getPlan().songs, fromSec);
        // 先頭の曲を読み込んでから開始時刻を決める。読み込みの時間は余裕に含めない
        await load(c, first);
        if (gen !== generation) return null;
        const when = c.currentTime + START_LEAD_SEC;
        sounding = true;
        await schedule(c, first, fromSec, endSec, when, gen, true);
        return gen === generation ? audibleAt(c, when, fromSec) : null;
      } catch (e) {
        // 先頭の曲だけ鳴り始めたまま失敗を返さない
        if (gen === generation) stopSources();
        throw e;
      }
    },

    stop: stopSources,

    levels() {
      return meters.map((analyser) => {
        analyser.getFloatTimeDomainData(meterBuffer);
        return meterBuffer.reduce((peak, v) => Math.max(peak, Math.abs(v)), 0);
      }) as [number, number];
    },

    async setDevice(id) {
      deviceId = id;
      if (ctx) await context();
    },

    async startSyncTest() {
      stopSources();
      const c = await context();
      const origin = c.currentTime + START_LEAD_SEC;
      for (let beat = 1; beat <= SYNC_BEATS; beat++) {
        const osc = c.createOscillator();
        const gain = c.createGain();
        gain.gain.value = 0.3;
        osc.frequency.value = 1000;
        osc.connect(gain).connect(bus!);
        osc.start(origin + beat);
        osc.stop(origin + beat + BEEP_SEC);
        sources.push(osc);
      }
      return audibleAt(c, origin, 0);
    },
  };
}

/** 音声の出力先の一覧。ラベルが取れないときは番号で出す */
export async function listAudioOutputs(): Promise<{ id: string; label: string }[]> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((d) => d.kind === "audiooutput").map((d, i) => ({ id: d.deviceId, label: d.label || `音声出力 ${i + 1}` }));
}
