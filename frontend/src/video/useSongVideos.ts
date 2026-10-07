import { useEffect, useState } from "react";
import { resolveVersion, type AssetVersion, type SetlistItem } from "@liveline/shared";
import { engine } from "../playback/engine";
import { api } from "../shared/api";
import { notifyError } from "../shared/notify";

/**
 * この曲のセットリスト項目（本番で使うバージョンと開始オフセット）と、素材バージョンの台帳。
 * 曲ページで 1 つだけ読み込み、映像のタブとタイムラインの両方に渡す。
 * 曲がセットリストにないときの item は null（本番では使われないので、選択はできない）
 */
export function useSongVideos(liveId: string, songId: string) {
  const [item, setItem] = useState<SetlistItem | null>(null);
  const [versions, setVersions] = useState<AssetVersion[]>([]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.getLive(liveId), api.listVersions(liveId, songId)])
      .then(([live, ledger]) => {
        if (cancelled) return;
        setItem(live.setlist.find((i) => i.songId === songId) ?? null);
        setVersions(ledger);
      })
      .catch(notifyError);
    return () => {
      cancelled = true;
    };
  }, [liveId, songId]);

  // セットリストの並びなどが別で変わっていても巻き戻さないよう、保存の直前にライブを読み直して、この項目だけを変える
  const update = async (patch: Partial<SetlistItem>) => {
    if (!item) return;
    try {
      const live = await api.getLive(liveId);
      const saved = await api.saveLive({ ...live, setlist: live.setlist.map((i) => (i.id === item.id ? { ...i, ...patch } : i)) });
      setItem(saved.setlist.find((i) => i.id === item.id) ?? null);
      // 再生の計画に反映する。別のライブを載せているときは差し替えない
      if (engine.getSnapshot().live?.id === liveId) void engine.setLive(saved);
    } catch (e) {
      notifyError(e);
    }
  };

  const addVersion = (version: AssetVersion) => setVersions((all) => [...all, version]);

  return {
    item,
    versions,
    update,
    addVersion,
    lyric: item ? resolveVersion(versions, "lyric", item.lyricVersionId) : undefined,
    motion: item ? resolveVersion(versions, "motion", item.motionVersionId) : undefined,
  };
}

export type SongVideos = ReturnType<typeof useSongVideos>;
