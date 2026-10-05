import { Button, Stack, Text, Title } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useState } from "react";
import type { Live } from "@textalive/shared";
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
      const dir = await desktop.chooseFolder();
      if (!dir) return;
      const result = await api.exportPackage(live.id, dir);
      notifications.show({
        color: "green",
        title: "ライブをエクスポートしました",
        message: `${result.dir}（${result.songs} 曲、${result.files} ファイル、${formatGB(result.bytes)}）`,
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
        別の PC でこのライブを再生するために、ライブで選んだバージョンの素材・音源・セットリスト・設定を 1 つのフォルダに書き出します。過去のバージョンは含みません。
        移動先のアプリで、ホーム画面の「ライブをインポート」からそのフォルダを選びます。
        {!desktop && " デスクトップアプリで使えます。"}
      </Text>
      <Button size="xs" variant="light" w="fit-content" disabled={!desktop || locked} loading={busy} onClick={run}>
        ライブをエクスポート
      </Button>
    </Stack>
  );
}
