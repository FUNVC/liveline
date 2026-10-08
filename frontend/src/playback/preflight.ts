// 事前チェック。必須素材が選ばれているかは plan.ts で、実際に読み込めるかはここで確かめる

import { loadLighting } from "../lighting/load";
import { errorMessage } from "../shared/format";
import type { Problem } from "./plan";
import type { Plan } from "./timeline";

const TIMEOUT_MS = 20_000;

/** メディアのメタデータを読み込めるか。読み込めなければ理由を返す */
export function probeMedia(url: string, kind: "audio" | "video"): Promise<string | null> {
  return new Promise((resolve) => {
    const element = document.createElement(kind);
    element.preload = "metadata";
    const finish = (reason: string | null) => {
      clearTimeout(timer);
      element.removeAttribute("src");
      element.load();
      resolve(reason);
    };
    const timer = setTimeout(() => finish("読み込みがタイムアウトしました"), TIMEOUT_MS);
    element.onloadedmetadata = () => finish(null);
    element.onerror = () => finish(element.error?.message || "読み込めません");
    element.src = url;
  });
}

/** 演出データを、再生と同じ手順で読み込めるか。読み込めなければ理由を返す */
export async function probeLighting(url: string): Promise<string | null> {
  try {
    await loadLighting(url);
    return null;
  } catch (e) {
    return errorMessage(e);
  }
}

/** itemIds の曲の音源・動画・演出データを読み込めるか確かめる。選択済みの素材だけが対象 */
export async function probeProblems(plan: Plan, itemIds: ReadonlySet<string>): Promise<Problem[]> {
  const checks = plan.songs
    .filter((song) => itemIds.has(song.itemId))
    .flatMap((song) =>
      (
        [
          ["音源", song.audioUrl, "audio"],
          ["リリック映像", song.lyricUrl, "video"],
          ["モーション映像", song.motionUrl, "video"],
          ["照明の演出データ", song.lightingUrl, "lighting"],
        ] as const
      )
        .filter(([, url]) => url !== "")
        .map(async ([asset, url, kind]): Promise<Problem | null> => {
          const reason = kind === "lighting" ? await probeLighting(url) : await probeMedia(url, kind);
          return reason ? { itemId: song.itemId, songName: song.name, asset, reason } : null;
        }),
    );
  return (await Promise.all(checks)).filter((p) => p !== null);
}
