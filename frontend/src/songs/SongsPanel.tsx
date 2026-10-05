import { Anchor, Button, Group, Stack, Text } from "@mantine/core";
import { Link, useNavigate } from "react-router";
import type { ProjectSummary } from "@textalive/shared";
import { songPath } from "../routes";
import { api } from "../shared/api";
import { notifyError } from "../shared/notify";

// ライブで使う曲の一覧。曲はライブごとに作る
export function SongsPanel({ liveId, songs }: { liveId: string; songs: ProjectSummary[] }) {
  const navigate = useNavigate();

  const createSong = async () => {
    const name = window.prompt("楽曲名");
    if (!name) return;
    try {
      navigate(songPath(liveId, (await api.createSong(liveId, name)).id));
    } catch (e) {
      notifyError(e);
    }
  };

  return (
    <Stack gap="xs">
      <Group>
        <Button size="xs" variant="light" onClick={createSong}>
          新規楽曲
        </Button>
      </Group>
      {songs.length === 0 && <Text c="dimmed">楽曲がありません。新規に作成してください。</Text>}
      {songs.map((song) => (
        <Anchor key={song.id} component={Link} to={songPath(liveId, song.id)}>
          {song.name}
        </Anchor>
      ))}
    </Stack>
  );
}
