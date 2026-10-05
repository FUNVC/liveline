import { ActionIcon, Anchor, Badge, Button, Group, Stack, Table, Text } from "@mantine/core";
import { IconArrowDown, IconArrowUp, IconTrash } from "@tabler/icons-react";
import { Link, useNavigate } from "react-router";
import type { Live, ProjectSummary, SetlistItem } from "@textalive/shared";
import { songPath } from "../routes";
import { formatTime } from "../shared/format";
import { useSongs, VersionCells } from "../versions/VersionCells";
import { api } from "../shared/api";
import { notifyError } from "../shared/notify";
import { useNamePrompt } from "../shared/useNamePrompt";

export function SetlistPanel({
  live,
  songs,
  locked,
  onSave,
}: {
  live: Live;
  songs: ProjectSummary[];
  // 本番再生中は曲順を変えられない
  locked: boolean;
  onSave: (patch: Partial<Live>) => void;
}) {
  const navigate = useNavigate();
  const { promptName, element } = useNamePrompt();

  const { setlist } = live;
  const { songs: loaded, registerMotion } = useSongs(live.id, setlist);
  const updateItem = (id: string, patch: Partial<SetlistItem>) =>
    onSave({ setlist: setlist.map((item) => (item.id === id ? { ...item, ...patch } : item)) });
  const move = (index: number, delta: number) => {
    const next = [...setlist];
    [next[index], next[index + delta]] = [next[index + delta], next[index]];
    onSave({ setlist: next });
  };
  // セットリストにない曲。再生には使われないが、編集は開ける
  const unused = songs.filter((s) => !setlist.some((item) => item.songId === s.id));
  const itemOf = (songId: string): SetlistItem => ({ id: crypto.randomUUID(), songId, lyricVersionId: null, motionVersionId: null, lightingVersionId: null });

  // 曲はライブごとに作って使うので、作った曲はセットリストの最後に入れてから開く
  const createSong = () =>
    promptName("楽曲名", async (name) => {
      try {
        const song = await api.createSong(live.id, name);
        onSave({ setlist: [...setlist, itemOf(song.id)] });
        navigate(songPath(live.id, song.id));
      } catch (e) {
        notifyError(e);
      }
    });

  return (
    <Stack gap="md">
      {element}
      <Text size="sm" c="dimmed">
        ライブで演奏する曲を、順番に並べます。曲名から曲の編集を開けます。セットリストにない曲も表の最後に「セットリスト外」として出ます。「追加」でセットリストに入れます。使う素材のバージョンは、曲ごとの行で選びます。新しいバージョンを登録しても、選んだバージョンは自動では変わりません。リリック映像のバージョンは、「映像」タブの書き出しで登録されます。照明の演出は選ばなくても再生でき、その曲は消灯します。
        {locked ? " 本番再生中は変更できません。一時停止してから変更してください。" : " 変更すると、一時停止中の再生は待機に戻ります。"}
      </Text>
      <Table verticalSpacing="sm">
        <Table.Thead>
          <Table.Tr>
            <Table.Th w={40} />
            <Table.Th w="20%">曲</Table.Th>
            <Table.Th>リリック映像</Table.Th>
            <Table.Th>モーション映像</Table.Th>
            <Table.Th>照明の演出</Table.Th>
            <Table.Th w={130} />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {setlist.map((item, index) => (
            <Table.Tr key={item.id}>
              <Table.Td w={40}>{index + 1}</Table.Td>
              <Table.Td>
                {songs.some((s) => s.id === item.songId) ? (
                  <Anchor component={Link} to={songPath(live.id, item.songId)}>
                    {songs.find((s) => s.id === item.songId)!.name}
                  </Anchor>
                ) : (
                  "（読み込めない曲）"
                )}
                {loaded.get(item.songId)?.project.audio && (
                  <Text size="xs" c="dimmed">
                    {formatTime(loaded.get(item.songId)!.project.audio!.durationMs)}
                  </Text>
                )}
              </Table.Td>
              <VersionCells
                liveId={live.id}
                item={item}
                song={loaded.get(item.songId)}
                locked={locked}
                onUpdate={(patch) => updateItem(item.id, patch)}
                onRegisterMotion={(file) => registerMotion(item.songId, file)}
              />
              <Table.Td w={130}>
                <Group gap={4} wrap="nowrap">
                  <ActionIcon variant="subtle" disabled={locked || index === 0} title="上へ" onClick={() => move(index, -1)}>
                    <IconArrowUp size={16} />
                  </ActionIcon>
                  <ActionIcon variant="subtle" disabled={locked || index === setlist.length - 1} title="下へ" onClick={() => move(index, 1)}>
                    <IconArrowDown size={16} />
                  </ActionIcon>
                  <ActionIcon
                    variant="subtle"
                    color="red"
                    disabled={locked}
                    title="セットリストから外す"
                    onClick={() => onSave({ setlist: setlist.filter((i) => i.id !== item.id) })}
                  >
                    <IconTrash size={16} />
                  </ActionIcon>
                </Group>
              </Table.Td>
            </Table.Tr>
          ))}
          {unused.map((song) => (
            <Table.Tr key={song.id}>
              <Table.Td w={40} />
              <Table.Td>
                <Anchor component={Link} to={songPath(live.id, song.id)}>
                  {song.name}
                </Anchor>
              </Table.Td>
              <Table.Td colSpan={3} />
              <Table.Td>
                <Group gap="xs" wrap="nowrap">
                  <Badge variant="light" color="gray">
                    セットリスト外
                  </Badge>
                  <Button size="compact-xs" variant="light" disabled={locked} onClick={() => onSave({ setlist: [...setlist, itemOf(song.id)] })}>
                    追加
                  </Button>
                </Group>
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      <Group>
        <Button size="xs" variant="light" disabled={locked} onClick={createSong}>
          新規楽曲
        </Button>
      </Group>
    </Stack>
  );
}
