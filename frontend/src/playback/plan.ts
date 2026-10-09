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
 * 各曲の音源は必須（曲の尺を決めるため）。リリック映像・モーション映像・照明の演出データは、選んだ場合だけ使う。
 * 選ばれていなければ URL は空で、映像は NO VIDEO・照明は消灯になる。選ばれたのに見つからない素材は問題にする。
 * 不足があっても曲の並びと尺は作る。再生できるのは problems が空のときだけ
 */
export function planFromLive(live: Live, sources: ReadonlyMap<string, SongSource>): { plan: Plan; problems: Problem[] } {
  const problems: Problem[] = [];
  const songs = live.setlist.map((item) => {
    const source = sources.get(item.songId);
    const songName = source?.name ?? "（読み込めない曲）";
    const problem = (asset: Problem["asset"], reason: string) => problems.push({ itemId: item.id, songName, asset, reason });
    if (!source) {
      problem("音源", "曲を読み込めません");
      return { itemId: item.id, songId: item.songId, name: songName, durationSec: 0, audioUrl: "", lyricUrl: "", motionUrl: "", motionLit: false, lyricOffsetSec: 0, motionOffsetSec: 0, lightingUrl: "" };
    }
    if (!source.audio) problem("音源", "音源がありません");
    // 映像は必須ではない。選ばれていなければ空（NO VIDEO）、選ばれたのに見つからなければ問題にする。最新を選んでバージョンがなければ空
    const videoUrl = (kind: AssetVersion["kind"], versionId: string | null, asset: Problem["asset"]) => {
      if (!versionId) return "";
      const version = resolveVersion(source.versions, kind, versionId);
      if (!version) {
        if (versionId !== LATEST_VERSION) problem(asset, "選ばれたバージョンが見つかりません");
        return "";
      }
      return api.versionVideoUrl(live.id, item.songId, version.id);
    };
    // 照明も同様に、選ばれていなければ消灯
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
      // 差し替えた音源を、同じ尺でも別の素材として扱えるよう、URL に sha256 を付ける（デコード済みの音源を使い回す判定に使う）
      audioUrl: source.audio ? `${api.audioUrl(live.id, item.songId)}?v=${source.audio.sha256}` : "",
      lyricUrl: videoUrl("lyric", item.lyricVersionId, "リリック映像"),
      motionUrl: videoUrl("motion", item.motionVersionId, "モーション映像"),
      motionLit: resolveVersion(source.versions, "motion", item.motionVersionId ?? "")?.lit ?? false,
      lyricOffsetSec: item.lyricOffsetMs / 1000,
      motionOffsetSec: item.motionOffsetMs / 1000,
      lightingUrl: lightingUrl(),
    };
  });
  if (songs.length === 0) problems.push({ itemId: "", songName: "セットリスト", asset: "音源", reason: "曲がありません" });
  return { plan: buildPlan(songs), problems };
}
