// ライブのセットリストから再生計画を作り、必須素材の不足を洗い出す

import type { AssetVersion, AudioInfo, Live } from "@textalive/shared";
import { api } from "../shared/api";
import { buildPlan, type Plan } from "./timeline";

export type SongSource = { name: string; audio: AudioInfo | null; versions: AssetVersion[] };

export type Problem = {
  itemId: string;
  songName: string;
  asset: "音源" | "リリック映像" | "モーション映像";
  reason: string;
};

/**
 * 各曲の音源・選択したリリック映像・選択したモーション映像は、すべて必須。
 * 不足があっても曲の並びと尺は作る（不足した素材の URL は空）。再生できるのは problems が空のときだけ
 */
export function planFromLive(live: Live, sources: ReadonlyMap<string, SongSource>): { plan: Plan; problems: Problem[] } {
  const problems: Problem[] = [];
  const songs = live.setlist.map((item) => {
    const source = sources.get(item.songId);
    const songName = source?.name ?? "（読み込めない曲）";
    const problem = (asset: Problem["asset"], reason: string) => problems.push({ itemId: item.id, songName, asset, reason });
    if (!source) {
      problem("音源", "曲を読み込めません");
      return { itemId: item.id, songId: item.songId, name: songName, durationSec: 0, audioUrl: "", lyricUrl: "", motionUrl: "" };
    }
    if (!source.audio) problem("音源", "音源がありません");
    const videoUrl = (kind: AssetVersion["kind"], versionId: string | null, asset: Problem["asset"]) => {
      if (!versionId) {
        problem(asset, "バージョンが選ばれていません");
        return "";
      }
      if (!source.versions.some((v) => v.id === versionId && v.kind === kind)) {
        problem(asset, "選ばれたバージョンが見つかりません");
        return "";
      }
      return api.versionVideoUrl(item.songId, versionId);
    };
    return {
      itemId: item.id,
      songId: item.songId,
      name: songName,
      durationSec: (source.audio?.durationMs ?? 0) / 1000,
      audioUrl: source.audio ? api.audioUrl(item.songId) : "",
      lyricUrl: videoUrl("lyric", item.lyricVersionId, "リリック映像"),
      motionUrl: videoUrl("motion", item.motionVersionId, "モーション映像"),
    };
  });
  if (songs.length === 0) problems.push({ itemId: "", songName: "セットリスト", asset: "音源", reason: "曲がありません" });
  return { plan: buildPlan(songs), problems };
}
