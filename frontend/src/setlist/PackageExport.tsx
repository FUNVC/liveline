import { Button, Stack, Text, Title } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useState } from "react";
import type { Live } from "@liveline/shared";
import { api } from "../shared/api";
import { formatGB } from "../shared/format";
import { notifyError } from "../shared/notify";

export function PackageExport({ live, locked }: { live: Live; locked: boolean }) {
  const [busy, setBusy] = useState(false);
  const desktop = window.desktop;

  const run = async () => {
    if (!desktop) return;
    setBusy(true);
    try {
      const file = await desktop.chooseSaveZip(`${live.name}.zip`);
      if (!file) return;
      const result = await api.exportPackage(live.id, file);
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
        別の PC でこのライブを使うために、セットリストで使用中の曲（歌詞・タイミング・音源）と選択中の映像・照明バージョン、セットリスト・設定を 1 つの zip に書き出します。
        移動先のアプリで、ホーム画面の「ライブをインポート」からその zip を選びます。
        {!desktop && " デスクトップアプリで使えます。"}
      </Text>
      <Button size="xs" variant="light" w="fit-content" disabled={!desktop || locked} loading={busy} onClick={run}>
        ライブをエクスポート
      </Button>
    </Stack>
  );
}
