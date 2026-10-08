import { useCallback, useEffect, useState } from "react";
import { resolveVersion, type AssetVersion, type SetlistItem } from "@liveline/shared";
import { engine } from "../playback/engine";
import { api, saveLiveInOrder } from "../shared/api";
import { notifyError } from "../shared/notify";
import { useExportJob } from "./exportJobs";

/**
 * この曲のセットリスト項目（本番で使うバージョンと開始オフセット）と、素材バージョンの台帳。
 * 曲ページで 1 つだけ読み込み、映像・照明のタブとタイムラインに渡す。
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

  // この項目だけを変える。セットリストの並びなどが別で変わっていても巻き戻さない
  const update = async (patch: Partial<Omit<SetlistItem, "id" | "songId">>) => {
    if (!item) return;
    try {
      const saved = await saveLiveInOrder(() => api.saveSetlistItem(liveId, item.id, patch));
      setItem(saved.setlist.find((i) => i.id === item.id) ?? null);
      // 再生の計画に反映する。別のライブを載せているときは差し替えない
      if (engine.getSnapshot().live?.id === liveId) void engine.setLive(saved);
    } catch (e) {
      notifyError(e);
    }
  };

  // 同じバージョンがすでにあれば追加しない（書き出しのやり直しで、登録済みのバージョンが返ることがある）
  const addVersion = useCallback(
    (version: AssetVersion) => setVersions((all) => (all.some((v) => v.id === version.id) ? all : [...all, version])),
    [],
  );

  // 書き出しは画面の外で動き、Editor が作り直されたあとに終わることもあるので、結果はここで台帳に取り込む
  const exported = useExportJob(songId)?.result?.version;
  useEffect(() => {
    if (exported) addVersion(exported);
  }, [exported, addVersion]);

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
