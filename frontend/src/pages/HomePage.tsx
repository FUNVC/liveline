import { Anchor, Button, Group, Stack, Text, Title } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import type { LiveSummary, ProjectSummary } from "@textalive/shared";
import { usePlaying } from "../playback/engine";
import { livePath, songPath } from "../routes";
import { api } from "../shared/api";
import { formatGB } from "../shared/format";
import { notifyError } from "../shared/notify";

export function HomePage() {
  const navigate = useNavigate();
  // 本番再生中は、ライブの作成・読み込みをしない（再生中のライブの内容が変わりうるため）
  const playing = usePlaying();
  const [lives, setLives] = useState<LiveSummary[] | null>(null);
  const [songs, setSongs] = useState<ProjectSummary[] | null>(null);

  useEffect(() => {
    api.listLives().then(setLives).catch(notifyError);
    api.listProjects().then(setSongs).catch(notifyError);
  }, []);

  const createLive = async () => {
    const name = window.prompt("ライブ名");
    if (!name) return;
    try {
      navigate(livePath((await api.createLive(name)).id));
    } catch (e) {
      notifyError(e);
    }
  };

  const createSong = async () => {
    const name = window.prompt("楽曲名");
    if (!name) return;
    try {
      navigate(songPath((await api.createProject(name)).id));
    } catch (e) {
      notifyError(e);
    }
  };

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
      <Stack gap="xs">
        <Group>
          <Title order={4}>楽曲</Title>
          <Button size="xs" variant="light" onClick={createSong}>
            新規楽曲
          </Button>
        </Group>
        {songs?.length === 0 && <Text c="dimmed">楽曲がありません。新規に作成してください。</Text>}
        {songs?.map((song) => (
          <Anchor key={song.id} component={Link} to={songPath(song.id)}>
            {song.name}
          </Anchor>
        ))}
      </Stack>
    </Stack>
  );
}
