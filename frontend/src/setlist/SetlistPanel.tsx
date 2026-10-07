import { ActionIcon, Anchor, Badge, Button, Group, Stack, Table, Text } from "@mantine/core";
import { IconGripVertical, IconTrash } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import type { Live, ProjectSummary, SetlistItem } from "@liveline/shared";
import { songPath } from "../routes";
import { formatTime } from "../shared/format";
import { api } from "../shared/api";
import { notifyError } from "../shared/notify";
import { useNamePrompt } from "../shared/useNamePrompt";

// セットリストの曲ごとの、音源の尺（ミリ秒）。音源がない曲は含まない
function useAudioDurations(liveId: string, setlist: SetlistItem[]) {
  const [durations, setDurations] = useState<ReadonlyMap<string, number>>(new Map());
  // 読み込みを始めた曲。音源がない曲や読み込み中の曲を、何度も取りに行かないため
  const requested = useRef(new Set<string>());
  const missing = [...new Set(setlist.map((item) => item.songId))].filter((id) => !requested.current.has(id));
  useEffect(() => {
    for (const id of missing) {
      requested.current.add(id);
      api
        .getProject(liveId, id)
        .then((project) => project.audio && setDurations((all) => new Map(all).set(id, project.audio!.durationMs)))
        .catch(notifyError);
    }
  }, [missing.join()]);
  return durations;
}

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
  const durations = useAudioDurations(live.id, setlist);
  // 掴んでいる行と、ドロップ先として強調する行（どちらも index）
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const endDrag = () => {
    setDragIndex(null);
    setOverIndex(null);
  };
  const drop = (to: number) => {
    if (dragIndex !== null && dragIndex !== to) {
      const next = [...setlist];
      const [moved] = next.splice(dragIndex, 1);
      next.splice(to, 0, moved);
      onSave({ setlist: next });
    }
    endDrag();
  };
  // セットリストにない曲。再生には使われないが、編集は開ける
  const unused = songs.filter((s) => !setlist.some((item) => item.songId === s.id));
  const itemOf = (songId: string): SetlistItem => ({
    id: crypto.randomUUID(),
    songId,
    lyricVersionId: null,
    motionVersionId: null,
    lightingVersionId: null,
    lyricOffsetMs: 0,
    motionOffsetMs: 0,
  });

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
      <Table verticalSpacing="sm">
        <Table.Thead>
          <Table.Tr>
            <Table.Th w={64} />
            <Table.Th>曲</Table.Th>
            <Table.Th w={50} />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {setlist.map((item, index) => (
            <Table.Tr
              key={item.id}
              onDragOver={(e) => {
                if (dragIndex === null) return;
                e.preventDefault();
                setOverIndex(index);
              }}
              onDrop={(e) => {
                e.preventDefault();
                drop(index);
              }}
              style={{
                opacity: dragIndex === index ? 0.4 : 1,
                // 下へ動かすときは行の下、上へ動かすときは行の上に挿入される
                boxShadow:
                  overIndex === index && dragIndex !== null && dragIndex !== index
                    ? `inset 0 ${dragIndex < index ? -2 : 2}px 0 var(--mantine-color-blue-6)`
                    : undefined,
              }}
            >
              <Table.Td
                w={64}
                // 行全体ではなく左端のセルだけを掴めるようにして、版の選択などの操作と干渉させない
                draggable={!locked}
                onDragStart={(e) => {
                  const row = e.currentTarget.closest("tr");
                  if (row) e.dataTransfer.setDragImage(row, 0, 0);
                  e.dataTransfer.effectAllowed = "move";
                  setDragIndex(index);
                }}
                onDragEnd={endDrag}
                style={{ cursor: locked ? undefined : "grab" }}
              >
                <Group gap={4} wrap="nowrap">
                  {!locked && <IconGripVertical size={16} />}
                  {index + 1}
                </Group>
              </Table.Td>
              <Table.Td>
                {songs.some((s) => s.id === item.songId) ? (
                  <Anchor component={Link} to={songPath(live.id, item.songId)}>
                    {songs.find((s) => s.id === item.songId)!.name}
                  </Anchor>
                ) : (
                  "（読み込めない曲）"
                )}
                {durations.has(item.songId) && (
                  <Text size="xs" c="dimmed">
                    {formatTime(durations.get(item.songId)!)}
                  </Text>
                )}
              </Table.Td>
              <Table.Td w={50}>
                <ActionIcon
                  variant="subtle"
                  color="red"
                  disabled={locked}
                  title="セットリストから外す"
                  onClick={() => onSave({ setlist: setlist.filter((i) => i.id !== item.id) })}
                >
                  <IconTrash size={16} />
                </ActionIcon>
              </Table.Td>
            </Table.Tr>
          ))}
          {unused.map((song) => (
            <Table.Tr key={song.id}>
              <Table.Td w={64} />
              <Table.Td>
                <Anchor component={Link} to={songPath(live.id, song.id)}>
                  {song.name}
                </Anchor>
              </Table.Td>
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
