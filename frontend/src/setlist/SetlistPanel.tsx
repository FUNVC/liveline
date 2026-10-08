import { ActionIcon, Anchor, Badge, Button, Collapse, Group, Stack, Table } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { IconChevronDown, IconChevronRight, IconCircle, IconGripVertical, IconTrash, IconX } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import type { Live, ProjectSummary, SetlistItem } from "@liveline/shared";
import { usePlaybackActions, usePosition } from "../playback/usePlaybackActions";
import { songPath } from "../routes";
import { formatTime, summaryLabel } from "../shared/format";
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

// 素材の指定状況を表す列。内容に合わせた最小の幅にする
const STATUS_HEADERS = ["音源", "リリック", "モーション", "照明"];
const MIN_WIDTH = { w: 1, style: { whiteSpace: "nowrap" } } as const;

// 版が選ばれているかを、背景の色で見分けられるようにする
function SelectedMark({ selected }: { selected: boolean }) {
  return (
    <Badge variant="filled" color={selected ? "blue" : "#a00"} radius="sm" px={6} pt={5} aria-label={selected ? "選択済み" : "未選択"}>
      {selected ? <IconCircle size={12} stroke={3} /> : <IconX size={12} stroke={3} />}
    </Badge>
  );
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
  onSave: (patch: Partial<Live>) => Promise<void>;
}) {
  const navigate = useNavigate();
  const [unusedOpened, { toggle: toggleUnused }] = useDisclosure(false);
  const { promptName, element } = useNamePrompt();

  const { setlist } = live;
  const songLabel = (songId: string) => {
    const song = songs.find((s) => s.id === songId);
    return song ? summaryLabel(song) : "（読み込めない曲）";
  };
  const durations = useAudioDurations(live.id, setlist);
  const { current, startSong, checking, confirm, element: playbackElement } = usePlaybackActions(usePosition());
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

  // 曲はライブごとに作って使うので、作った曲はセットリストの最後に入れてから開く。
  // 曲ページはライブを読み直してセットリストの項目を探すので、保存が終わってから移る
  const createSong = () =>
    promptName("楽曲名", async (name) => {
      try {
        const song = await api.createSong(live.id, name);
        await onSave({ setlist: [...setlist, itemOf(song.id)] });
        navigate(songPath(live.id, song.id));
      } catch (e) {
        notifyError(e);
      }
    });

  return (
    <Stack gap="md">
      {element}
      {playbackElement}
      <Table verticalSpacing="sm" w="auto">
        <Table.Thead>
          <Table.Tr>
            <Table.Th w={64} />
            <Table.Th w={240}>楽曲</Table.Th>
            <Table.Th w={80}>秒数</Table.Th>
            {STATUS_HEADERS.map((label) => (
              <Table.Th key={label} {...MIN_WIDTH}>
                {label}
              </Table.Th>
            ))}
            <Table.Th w={120}>再生</Table.Th>
            <Table.Th w={50} />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {setlist.map((item, index) => (
            <Table.Tr
              key={item.id}
              bg={current?.itemId === item.id ? "var(--mantine-color-dark-6)" : undefined}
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
              <Table.Td w={240}>
                {songs.some((s) => s.id === item.songId) ? (
                  <Anchor component={Link} to={songPath(live.id, item.songId)}>
                    {songLabel(item.songId)}
                  </Anchor>
                ) : (
                  songLabel(item.songId)
                )}
              </Table.Td>
              <Table.Td w={80}>{durations.has(item.songId) ? formatTime(durations.get(item.songId)!) : ""}</Table.Td>
              {[durations.has(item.songId), item.lyricVersionId !== null, item.motionVersionId !== null, item.lightingVersionId !== null].map((selected, i) => (
                <Table.Td key={STATUS_HEADERS[i]} {...MIN_WIDTH}>
                  <SelectedMark selected={selected} />
                </Table.Td>
              ))}
              <Table.Td w={120}>
                <Button size="compact-xs" disabled={checking} onClick={() => startSong(item.id)}>
                  ここから再生
                </Button>
              </Table.Td>
              <Table.Td w={50}>
                <ActionIcon
                  variant="subtle"
                  color="red"
                  disabled={locked}
                  title="セットリストから外す"
                  onClick={() =>
                    confirm(`「${songLabel(item.songId)}」をセットリストから外します。選んでいた版とずれの設定は失われます。`, () =>
                      onSave({ setlist: setlist.filter((i) => i.id !== item.id) }),
                    )
                  }
                >
                  <IconTrash size={16} />
                </ActionIcon>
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
      {unused.length > 0 && (
        <Stack gap="xs">
          <Anchor component="button" type="button" size="sm" onClick={toggleUnused} style={{ alignSelf: "flex-start" }}>
            {unusedOpened ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />} セットリスト外の曲（{unused.length}）
          </Anchor>
          <Collapse expanded={unusedOpened}>
            <Table verticalSpacing="xs" w="auto">
              <Table.Tbody>
                {unused.map((song) => (
                  <Table.Tr key={song.id}>
                    <Table.Td w={64} />
                    <Table.Td w={240}>
                      <Anchor component={Link} to={songPath(live.id, song.id)}>
                        {summaryLabel(song)}
                      </Anchor>
                    </Table.Td>
                    <Table.Td>
                      <Button size="compact-xs" variant="light" disabled={locked} onClick={() => onSave({ setlist: [...setlist, itemOf(song.id)] })}>
                        追加
                      </Button>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Collapse>
        </Stack>
      )}
    </Stack>
  );
}
