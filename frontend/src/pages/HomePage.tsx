import { Anchor, Button, Group, Stack, Text, Title } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import type { LiveSummary } from "@textalive/shared";
import { usePlaying } from "../playback/engine";
import { livePath } from "../routes";
import { api } from "../shared/api";
import { formatGB } from "../shared/format";
import { notifyError } from "../shared/notify";
import { useNamePrompt } from "../shared/useNamePrompt";

export function HomePage() {
  const navigate = useNavigate();
  // 本番再生中は、ライブの作成・読み込みをしない（再生中のライブの内容が変わりうるため）
  const playing = usePlaying();
  const [lives, setLives] = useState<LiveSummary[] | null>(null);
  const { promptName, element } = useNamePrompt();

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

  // 書き出した再生パッケージを、この workspace へ取り込んで開く
  const importPackage = async () => {
    const dir = await window.desktop?.chooseFolder();
    if (!dir) return;
    try {
      let result = await api.importPackage(dir, false);
      if (result.exists) {
        if (!window.confirm(`ライブ「${result.name}」はすでにあります。パッケージの内容で置き換えますか？`)) return;
        result = await api.importPackage(dir, true);
      }
      if (result.exists) return;
      notifications.show({
        color: "green",
        title: "再生パッケージを読み込みました",
        message: `${result.name}（${result.songs} 曲、${result.files} ファイルをコピー、${formatGB(result.bytes)}）`,
        autoClose: false,
      });
      navigate(livePath(result.liveId));
    } catch (e) {
      notifyError(e);
    }
  };

  return (
    <Stack gap="xl" p="md" maw={720}>
      {element}
      <Stack gap="xs">
        <Group>
          <Title order={4}>ライブ</Title>
          <Button size="xs" variant="light" disabled={playing} onClick={createLive}>
            新規ライブ
          </Button>
          {window.desktop && (
            <Button size="xs" variant="light" disabled={playing} onClick={importPackage}>
              再生パッケージを読み込む
            </Button>
          )}
        </Group>
        {lives?.length === 0 && <Text c="dimmed">ライブがありません。新規に作成してください。</Text>}
        {lives?.map((live) => (
          <Anchor key={live.id} component={Link} to={livePath(live.id)}>
            {live.name}
          </Anchor>
        ))}
      </Stack>
    </Stack>
  );
}
