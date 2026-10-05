import { ActionIcon, Button, Group, NativeSelect, Stack, Table, Text } from "@mantine/core";
import { IconArrowDown, IconArrowUp, IconTrash } from "@tabler/icons-react";
import { useState } from "react";
import type { Live, ProjectSummary } from "@textalive/shared";
import { LiveSettingsForm } from "./LiveSettingsForm";
import { PackageExport } from "./PackageExport";

export function SetlistPanel({
  live,
  songs,
  locked,
  onSave,
  onChange,
}: {
  live: Live | null;
  songs: ProjectSummary[];
  // 本番再生中は曲順を変えられない
  locked: boolean;
  onSave: (patch: Partial<Live>) => void;
  onChange: (live: Live) => void;
}) {
  const [adding, setAdding] = useState<string | null>(null);
  if (!live) return <Text c="dimmed">ライブを選ぶか、新規に作成してください。</Text>;

  const { setlist } = live;
  const move = (index: number, delta: number) => {
    const next = [...setlist];
    [next[index], next[index + delta]] = [next[index + delta], next[index]];
    onSave({ setlist: next });
  };

  return (
    <Stack gap="lg">
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          ライブで演奏する曲を、順番に並べます。同じ曲を複数回入れられます。使う素材のバージョンは「素材・バージョン」で選びます。
          {locked ? " 本番再生中は変更できません。一時停止してから変更してください。" : " 変更すると、一時停止中の再生は待機に戻ります。"}
        </Text>
        <Table verticalSpacing="xs" maw={640}>
          <Table.Tbody>
            {setlist.map((item, index) => (
              <Table.Tr key={item.id}>
                <Table.Td w={40}>{index + 1}</Table.Td>
                <Table.Td>{songs.find((s) => s.id === item.songId)?.name ?? "（読み込めない曲）"}</Table.Td>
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
            onClick={() =>
              adding &&
              onSave({ setlist: [...setlist, { id: crypto.randomUUID(), songId: adding, lyricVersionId: null, motionVersionId: null }] })
            }
          >
            追加
          </Button>
        </Group>
      </Stack>
      <LiveSettingsForm live={live} locked={locked} onSave={onSave} onChange={onChange} />
      <PackageExport live={live} locked={locked} />
    </Stack>
  );
}
