// このPCの出力設定（画面の割り当て、音声出力、映像のタイミング補正）。
// ライブやセットリストとは別に、再生するPCごとに保存する。

import { OUTPUT_ROLES, type OutputRole } from "./protocol";

export type OutputSettings = {
  // OS のディスプレイ id。未割り当ては null
  displayIds: Record<OutputRole, string | null>;
  // 音声の出力先。null は OS の既定
  audioDeviceId: string | null;
  // 音声に対する映像の補正。プラスで映像を進める（表示が遅い機器を補う）
  offsetsMs: Record<OutputRole, number>;
};

export const DEFAULT_OUTPUT_SETTINGS: OutputSettings = {
  displayIds: { lyricA: null, lyricB: null, motion: null },
  audioDeviceId: null,
  offsetsMs: { lyricA: 0, lyricB: 0, motion: 0 },
};

const STORAGE_KEY = "textalive.outputSettings";

export function parseOutputSettings(raw: string | null): OutputSettings {
  let value: any;
  try {
    value = raw ? JSON.parse(raw) : null;
  } catch {
    value = null;
  }
  const pick = <T,>(read: (role: OutputRole) => T) => Object.fromEntries(OUTPUT_ROLES.map((r) => [r, read(r)])) as Record<OutputRole, T>;
  return {
    displayIds: pick((r) => (typeof value?.displayIds?.[r] === "string" ? value.displayIds[r] : null)),
    audioDeviceId: typeof value?.audioDeviceId === "string" ? value.audioDeviceId : null,
    offsetsMs: pick((r) => (Number.isFinite(value?.offsetsMs?.[r]) ? value.offsetsMs[r] : 0)),
  };
}

export const loadOutputSettings = () => parseOutputSettings(localStorage.getItem(STORAGE_KEY));

export const saveOutputSettings = (settings: OutputSettings) => localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
