import { Anchor, Button, Group, Stack, Text, Title } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import type { LiveSummary, PackageDiff } from "@liveline/shared";
import { usePlaying } from "../playback/engine";
import { livePath } from "../routes";
import { api } from "../shared/api";
import { errorMessage, formatGB, summaryLabel } from "../shared/format";
import { notifyError } from "../shared/notify";
import { PackageSyncDialog } from "../setlist/PackageSyncDialog";
import { useNamePrompt } from "../shared/useNamePrompt";

export function HomePage() {
  const navigate = useNavigate();
  // 本番再生中は、ライブの作成・読み込みをしない（再生中のライブの内容が変わりうるため）
  const playing = usePlaying();
  const [lives, setLives] = useState<LiveSummary[] | null>(null);
  const { promptName, element } = useNamePrompt();
  // 同じライブがすでにあるときの、取り込む zip と、いまのライブとの違い
  const [sync, setSync] = useState<{ file: string; diff: PackageDiff } | null>(null);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    api.listLives().then(setLives).catch(notifyError);
  }, []);

  const createLive = () =>
    promptName("ライブ名", async (name) => {
      try {
        navigate(livePath((await api.createLive(name)).id));
      } catch (e) {
        notifyError(e);
      }
    });

  // エクスポートしたライブを、この workspace へ取り込んで開く。同じライブがすでにあるときは、違う要素を選んで取り込む
  const importPackage = async () => {
    const file = await window.desktop?.chooseZip();
    if (!file) return;
    try {
      let result = await api.importPackage(file, false);
      if (result.exists) {
        try {
          setSync({ file, diff: await api.inspectPackage(file) });
          return;
        } catch (e) {
          // いまのライブを読めないなどで違いを調べられないときは、ライブごと置き換えて直せるようにする
          if (!window.confirm(`ライブ「${result.name}」はすでにありますが、違いを調べられません（${errorMessage(e)}）。zip の内容で、曲も含めてライブごと置き換えますか？`)) return;
          result = await api.importPackage(file, true);
        }
      }
      if (result.exists) return;
      notifications.show({
        color: "green",
        title: "ライブをインポートしました",
        message: `${result.name}（${result.songs} 曲、${result.files} ファイル、${formatGB(result.bytes)}）`,
        autoClose: false,
      });
      navigate(livePath(result.liveId));
    } catch (e) {
      notifyError(e);
    }
  };

  const applySync = async (keys: string[]) => {
    if (!sync) return;
    setSyncing(true);
    try {
      const { applied, backup } = await api.mergePackage(sync.file, keys);
      notifications.show({
        color: "green",
        title: "同期しました",
        message: `${applied} 件を取り込みました${backup ? `。置き換えたファイルは ${backup} に退避しています` : ""}`,
        autoClose: false,
      });
      setSync(null);
      navigate(livePath(sync.diff.liveId));
    } catch (e) {
      notifyError(e);
    } finally {
      setSyncing(false);
    }
  };

  return (
    <Stack gap="xl" p="md" maw={720}>
      {element}
      <PackageSyncDialog diff={sync?.diff ?? null} busy={syncing} onApply={applySync} onClose={() => setSync(null)} />
      <Stack gap="xs">
        <Group>
          <Title order={4}>ライブ</Title>
          <Button size="xs" variant="light" disabled={playing} onClick={createLive}>
            新規ライブ
          </Button>
          {window.desktop && (
            <Button size="xs" variant="light" disabled={playing} onClick={importPackage}>
              ライブをインポート
            </Button>
          )}
        </Group>
        {lives?.length === 0 && <Text c="dimmed">ライブがありません。新規に作成してください。</Text>}
        {lives?.map((live) => (
          <Anchor key={live.id} component={Link} to={livePath(live.id)}>
            {summaryLabel(live)}
          </Anchor>
        ))}
      </Stack>
    </Stack>
  );
}
