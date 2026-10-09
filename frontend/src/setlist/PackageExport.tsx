import { Button, Checkbox, Stack, Text, Title } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useEffect, useState } from "react";
import { resolveVersion, type AssetVersion, type Live, type ProjectSummary, type SetlistItem } from "@liveline/shared";
import { api } from "../shared/api";
import { formatDateTime, formatGB, summaryLabel } from "../shared/format";
import { notifyError } from "../shared/notify";

const KIND_LABEL: Record<AssetVersion["kind"], string> = { lyric: "リリックビデオ", motion: "モーション映像", lighting: "照明" };

// セットリストで選んでいるバージョン。最初に選んでおく
const usedVersionIds = (item: SetlistItem, ledger: AssetVersion[]) =>
  (["lyric", "motion", "lighting"] as const).flatMap((kind) => resolveVersion(ledger, kind, item[`${kind}VersionId`])?.id ?? []);

export function PackageExport({ live, songs, locked }: { live: Live; songs: ProjectSummary[]; locked: boolean }) {
  const [busy, setBusy] = useState(false);
  // 外した曲・音源と、選び直したバージョン。触っていない項目は、初期値（全曲・音源あり・選んでいるバージョン）のまま
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [noAudio, setNoAudio] = useState<ReadonlySet<string>>(new Set());
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [ledgers, setLedgers] = useState<Record<string, AssetVersion[]>>({});
  const desktop = window.desktop;

  const songIds = live.setlist.map((item) => item.songId).join(",");
  useEffect(() => {
    let cancelled = false;
    Promise.all(live.setlist.map(async (item) => [item.songId, await api.listVersions(live.id, item.songId)] as const))
      .then((entries) => !cancelled && setLedgers(Object.fromEntries(entries)))
      .catch(notifyError);
    return () => {
      cancelled = true;
    };
  }, [live.id, songIds]);

  const songLabel = (songId: string) => {
    const song = songs.find((s) => s.id === songId);
    return song ? summaryLabel(song) : "（読み込めない曲）";
  };
  const chosen = live.setlist.filter((item) => !excluded.has(item.id));
  // 素材バージョンの一覧が届くまでは、選んでいるバージョンが分からないので書き出せない
  const loaded = live.setlist.every((item) => ledgers[item.songId]);
  const versionIds = (item: SetlistItem) => picked[item.id] ?? usedVersionIds(item, ledgers[item.songId] ?? []);

  const flip = (set: ReadonlySet<string>, id: string, on: boolean) => {
    const next = new Set(set);
    if (on) next.delete(id);
    else next.add(id);
    return next;
  };
  const toggleVersion = (item: SetlistItem, id: string, on: boolean) =>
    setPicked((prev) => {
      const current = prev[item.id] ?? usedVersionIds(item, ledgers[item.songId] ?? []);
      return { ...prev, [item.id]: on ? [...current, id] : current.filter((v) => v !== id) };
    });

  const run = async () => {
    if (!desktop) return;
    setBusy(true);
    try {
      const file = await desktop.chooseSaveZip(`${live.name}.zip`);
      if (!file) return;
      const result = await api.exportPackage(
        live.id,
        file,
        chosen.map((item) => ({ itemId: item.id, audio: !noAudio.has(item.id), versionIds: versionIds(item) })),
      );
      notifications.show({
        color: "green",
        title: "ライブをエクスポートしました",
        message: `${result.file}（${result.songs} 曲、${result.files} ファイル、${formatGB(result.bytes)}）`,
        autoClose: false,
      });
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack gap="md">
      <Title order={5}>ライブのエクスポート・同期</Title>
      <Text size="sm" c="dimmed">
        別の PC でこのライブを使うため、または同じライブを持つ人に更新を渡すために、チェックした曲と要素を 1 つの zip に書き出します。
        曲の歌詞・タイミング・設定とセットリスト・ライブの設定は、いつも入ります。音源と素材バージョン（映像・照明）は、重いので、入れるものを選べます。
        チェックを外した曲は、zip のセットリストにも入りません。
        移動先のアプリで、ホーム画面の「ライブをインポート」からその zip を選びます。同じライブがすでにあるときは、違う要素を一覧にして、取り込むものを選べます。
        {!desktop && " デスクトップアプリで使えます。"}
      </Text>
      <Stack gap="sm">
        {live.setlist.map((item, i) => {
          const ledger = ledgers[item.songId] ?? [];
          const on = !excluded.has(item.id);
          return (
            <Stack key={item.id} gap={2}>
              <Checkbox
                size="xs"
                disabled={locked}
                label={`${i + 1}. ${songLabel(item.songId)}`}
                checked={on}
                onChange={(e) => setExcluded(flip(excluded, item.id, e.currentTarget.checked))}
              />
              {on && (
                <Stack gap={2} pl="lg">
                  <Checkbox size="xs" disabled={locked} label="音源" checked={!noAudio.has(item.id)} onChange={(e) => setNoAudio(flip(noAudio, item.id, e.currentTarget.checked))} />
                  {ledger.map((version) => (
                    <Checkbox
                      key={version.id}
                      size="xs"
                      disabled={locked}
                      label={`${KIND_LABEL[version.kind]}「${version.name}」（${formatDateTime(version.createdAt)}）`}
                      checked={versionIds(item).includes(version.id)}
                      onChange={(e) => toggleVersion(item, version.id, e.currentTarget.checked)}
                    />
                  ))}
                </Stack>
              )}
            </Stack>
          );
        })}
      </Stack>
      <Button size="xs" variant="light" w="fit-content" disabled={!desktop || locked || !loaded || chosen.length === 0} loading={busy} onClick={run}>
        {chosen.length === live.setlist.length ? "ライブをエクスポート" : `選んだ ${chosen.length} 曲でエクスポート`}
      </Button>
    </Stack>
  );
}
