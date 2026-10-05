import { ActionIcon, Anchor, Badge, Button, Group, NativeSelect, Stack, Table, Text } from "@mantine/core";
import { IconArrowDown, IconArrowUp, IconTrash } from "@tabler/icons-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import type { Live, ProjectSummary, SetlistItem } from "@textalive/shared";
import { songPath } from "../routes";
import { api } from "../shared/api";
import { notifyError } from "../shared/notify";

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
  const [adding, setAdding] = useState<string | null>(null);

  const { setlist } = live;
  const move = (index: number, delta: number) => {
    const next = [...setlist];
    [next[index], next[index + delta]] = [next[index + delta], next[index]];
    onSave({ setlist: next });
  };
  // セットリストにない曲。再生には使われないが、編集は開ける
  const unused = songs.filter((s) => !setlist.some((item) => item.songId === s.id));
  const itemOf = (songId: string): SetlistItem => ({ id: crypto.randomUUID(), songId, lyricVersionId: null, motionVersionId: null, lightingVersionId: null });

  // 曲はライブごとに作って使うので、作った曲はセットリストの最後に入れてから開く
  const createSong = async () => {
    const name = window.prompt("楽曲名");
    if (!name) return;
    try {
      const song = await api.createSong(live.id, name);
      onSave({ setlist: [...setlist, itemOf(song.id)] });
      navigate(songPath(live.id, song.id));
    } catch (e) {
      notifyError(e);
    }
  };

  return (
    <Stack gap="md">
      <Text size="sm" c="dimmed">
        ライブで演奏する曲を、順番に並べます。同じ曲を複数回入れられます。曲名から曲の編集を開けます。セットリストにない曲も表の最後に出ますが、素材は選べず、再生にも使われません。使う素材のバージョンは「素材・バージョン」で選びます。
        {locked ? " 本番再生中は変更できません。一時停止してから変更してください。" : " 変更すると、一時停止中の再生は待機に戻ります。"}
      </Text>
      <Table verticalSpacing="xs" maw={640}>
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
              </Table.Td>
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
              <Table.Td w={130}>
                <Badge variant="light" color="gray">
                  セットリスト外
                </Badge>
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      <Group align="flex-end">
        <NativeSelect
          size="xs"
          w={280}
          label="曲を追加"
          disabled={locked}
          value={adding ?? ""}
          data={[{ value: "", label: "曲を選ぶ" }, ...songs.map((s) => ({ value: s.id, label: s.name }))]}
          onChange={(e) => setAdding(e.currentTarget.value || null)}
        />
        <Button
          size="xs"
          variant="light"
          disabled={locked || !adding}
          onClick={() => adding && onSave({ setlist: [...setlist, itemOf(adding)] })}
        >
          追加
        </Button>
        <Button size="xs" variant="light" disabled={locked} onClick={createSong}>
          新規楽曲
        </Button>
      </Group>
    </Stack>
  );
}
