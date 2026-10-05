// 一時的な引き継ぎ。以前この PC の localStorage に保存していた出力の設定を、ライブの設定へ移す。
// ライブが 1 つだけのときに、そのライブへ移す。引き継ぎが済んだら、このファイルごと消す

import { notifications } from "@mantine/notifications";
import { DEFAULT_OUTPUT_SETTINGS, type OutputSettings } from "@textalive/shared";
import { api } from "../shared/api";
import { notifyError } from "../shared/notify";
import { engine } from "./engine";

const STORAGE_KEY = "textalive.outputSettings";

export async function migrateOutputSettings() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return;
  try {
    const saved = JSON.parse(raw) as Partial<OutputSettings>;
    const outputs: OutputSettings = {
      displayIds: { ...DEFAULT_OUTPUT_SETTINGS.displayIds, ...saved.displayIds },
      audioDeviceId: saved.audioDeviceId ?? null,
      offsetsMs: { ...DEFAULT_OUTPUT_SETTINGS.offsetsMs, ...saved.offsetsMs },
      fixtures: { ...DEFAULT_OUTPUT_SETTINGS.fixtures, ...saved.fixtures },
    };
    const lives = await api.listLives();
    if (lives.length !== 1) throw new Error(`ライブが ${lives.length} 個あるので、出力の設定を引き継げません`);
    const [live] = lives;
    await api.saveOutputs(live.id, outputs);
    // 画面で開いているライブは engine が出力の設定を持っているので、そちらにも反映する
    if (engine.getSnapshot().live?.id === live.id) engine.setOutputSettings(outputs);
    localStorage.removeItem(STORAGE_KEY);
    notifications.show({ color: "green", title: "出力の設定を引き継ぎました", message: `この PC に保存していた設定を、ライブ「${live.name}」に移しました`, autoClose: false });
  } catch (e) {
    notifyError(e);
  }
}
