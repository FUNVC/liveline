import { Button, Checkbox, Stack, Text, Title } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useState } from "react";
import type { Live, ProjectSummary } from "@liveline/shared";
import { api } from "../shared/api";
import { formatGB, summaryLabel } from "../shared/format";
import { notifyError } from "../shared/notify";

export function PackageExport({ live, songs, locked }: { live: Live; songs: ProjectSummary[]; locked: boolean }) {
  const [busy, setBusy] = useState(false);
  // 外した項目。あとからセットリストに足した曲は、外していないので入る
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const desktop = window.desktop;
  const songLabel = (songId: string) => {
    const song = songs.find((s) => s.id === songId);
    return song ? summaryLabel(song) : "（読み込めない曲）";
  };
  const chosen = live.setlist.filter((item) => !excluded.has(item.id));

  const toggle = (id: string, checked: boolean) =>
    setExcluded((prev) => {
      const next = new Set(prev);
      if (checked) next.delete(id);
      else next.add(id);
      return next;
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
        chosen.map((item) => item.id),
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
      <Title order={5}>ライブのエクスポート</Title>
      <Text size="sm" c="dimmed">
        別の PC でこのライブを使うために、チェックした曲（歌詞・タイミング・音源）と選択中の映像・照明バージョン、セットリスト・設定を 1 つの zip に書き出します。
        チェックを外した曲は、zip のセットリストにも入りません。
        移動先のアプリで、ホーム画面の「ライブをインポート」からその zip を選びます。
        {!desktop && " デスクトップアプリで使えます。"}
      </Text>
      <Stack gap={4}>
        {live.setlist.map((item, i) => (
          <Checkbox
            key={item.id}
            size="xs"
            disabled={locked}
            label={`${i + 1}. ${songLabel(item.songId)}`}
            checked={!excluded.has(item.id)}
            onChange={(e) => toggle(item.id, e.currentTarget.checked)}
          />
        ))}
      </Stack>
      <Button size="xs" variant="light" w="fit-content" disabled={!desktop || locked || chosen.length === 0} loading={busy} onClick={run}>
        {chosen.length === live.setlist.length ? "ライブをエクスポート" : `選んだ ${chosen.length} 曲でエクスポート`}
      </Button>
    </Stack>
  );
}
