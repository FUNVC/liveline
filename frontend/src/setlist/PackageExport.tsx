import { Button, Stack, Text, Title } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useState } from "react";
import type { Live } from "@textalive/shared";
import { api } from "../shared/api";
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
        title: "再生パッケージを書き出しました",
        message: `${result.dir}（${result.songs} 曲、${result.files} ファイル、${(result.bytes / 1024 ** 3).toFixed(2)} GB）`,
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
      <Title order={5}>再生パッケージ</Title>
      <Text size="sm" c="dimmed">
        選んだバージョンの素材と音源だけを 1 つのフォルダに書き出します。移動先では、環境変数 TEXTALIVE_WORKSPACE にそのフォルダを指定して起動します。
        {!desktop && " デスクトップアプリで使えます。"}
      </Text>
      <Button size="xs" variant="light" w="fit-content" disabled={!desktop || locked} loading={busy} onClick={run}>
        再生パッケージを書き出す
      </Button>
    </Stack>
  );
}
