// ライブのセットリストから再生計画を作り、必須素材の不足を洗い出す

import { LATEST_VERSION, resolveVersion, type AssetVersion, type AudioInfo, type Live } from "@liveline/shared";
import { api } from "../shared/api";
import { buildPlan, type Plan } from "./timeline";

export type SongSource = { name: string; audio: AudioInfo | null; versions: AssetVersion[] };

export type Problem = {
  itemId: string;
  songName: string;
  asset: "音源" | "リリック映像" | "モーション映像" | "照明の演出データ";
  reason: string;
};

/**
 * 各曲の音源・選択したリリック映像・選択したモーション映像は、すべて必須。照明の演出データは選んだ場合だけ。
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
      return { itemId: item.id, songId: item.songId, name: songName, durationSec: 0, audioUrl: "", lyricUrl: "", motionUrl: "", lyricOffsetSec: 0, motionOffsetSec: 0, lightingUrl: "" };
    }
    if (!source.audio) problem("音源", "音源がありません");
    const videoUrl = (kind: AssetVersion["kind"], versionId: string | null, asset: Problem["asset"]) => {
      if (!versionId) {
        problem(asset, "バージョンが選ばれていません");
        return "";
      }
      const version = resolveVersion(source.versions, kind, versionId);
      if (!version) {
        problem(asset, "選ばれたバージョンが見つかりません");
        return "";
      }
      return api.versionVideoUrl(live.id, item.songId, version.id);
    };
    // 照明は必須ではない。選ばれていなければ消灯、選ばれたのに見つからなければ問題にする。最新を選んでバージョンがなければ消灯
    const lightingUrl = () => {
      if (!item.lightingVersionId) return "";
      const version = resolveVersion(source.versions, "lighting", item.lightingVersionId);
      if (!version) {
        if (item.lightingVersionId !== LATEST_VERSION) problem("照明の演出データ", "選ばれたバージョンが見つかりません");
        return "";
      }
      return api.versionLightingUrl(live.id, item.songId, version.id);
    };
    return {
      itemId: item.id,
      songId: item.songId,
      name: songName,
      durationSec: (source.audio?.durationMs ?? 0) / 1000,
      audioUrl: source.audio ? api.audioUrl(live.id, item.songId) : "",
      lyricUrl: videoUrl("lyric", item.lyricVersionId, "リリック映像"),
      motionUrl: videoUrl("motion", item.motionVersionId, "モーション映像"),
      lyricOffsetSec: item.lyricOffsetMs / 1000,
      motionOffsetSec: item.motionOffsetMs / 1000,
      lightingUrl: lightingUrl(),
    };
  });
  if (songs.length === 0) problems.push({ itemId: "", songName: "セットリスト", asset: "音源", reason: "曲がありません" });
  return { plan: buildPlan(songs), problems };
}
