// 同じライブがすでにあるときの取り込み。zip との違いを要素ごとに並べ、取り込むものを選ぶ。

import { Badge, Button, Checkbox, Group, Modal, Stack, Text } from "@mantine/core";
import { useEffect, useState } from "react";
import type { PackageDiff, PackageElement } from "@liveline/shared";
import { formatBytes, formatDateTime } from "../shared/format";

const STATE_LABEL = { new: "新しい", different: "違う" } as const;

function ElementRow({ element, checked, onChange }: { element: PackageElement; checked: boolean; onChange: (on: boolean) => void }) {
  const incomingNewer = element.localAt !== null && element.incomingAt > element.localAt;
  return (
    <Checkbox
      size="xs"
      checked={checked}
      onChange={(e) => onChange(e.currentTarget.checked)}
      label={
        <Group gap={6}>
          <Text size="sm">{element.label}</Text>
          <Badge size="xs" variant="light" color={element.state === "new" ? "green" : "yellow"}>
            {STATE_LABEL[element.state]}
          </Badge>
          {element.bytes > 0 && (
            <Text size="xs" c="dimmed">
              {formatBytes(element.bytes)}
            </Text>
          )}
        </Group>
      }
      description={
        <>
          {element.detail && <>{element.detail}　</>}
          zip: {formatDateTime(element.incomingAt)}
          {element.localAt && ` / この PC: ${formatDateTime(element.localAt)}（${incomingNewer ? "zip のほうが新しい" : "この PC のほうが新しい"}）`}
        </>
      }
    />
  );
}

export function PackageSyncDialog({
  diff,
  busy,
  onApply,
  onClose,
}: {
  diff: PackageDiff | null;
  busy: boolean;
  onApply: (keys: string[]) => void;
  onClose: () => void;
}) {
  const all = diff ? [...diff.live, ...diff.songs.flatMap((s) => s.elements)] : [];
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  // 別の zip を開いたときは、最初に選んでおく要素から選び直す
  useEffect(() => setSelected(new Set(all.filter((e) => e.suggested).map((e) => e.key))), [diff]);

  const set = (key: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  const sections = diff ? [{ title: "ライブ全体", elements: diff.live }, ...diff.songs.map((s) => ({ title: s.name, elements: s.elements }))].filter((s) => s.elements.length > 0) : [];

  return (
    <Modal opened={diff !== null} onClose={onClose} size="lg" title={diff && `ライブ「${diff.name}」を同期`}>
      {diff && (
        <Stack gap="md">
          {all.length === 0 ? (
            <Text size="sm">この zip との違いはありません。</Text>
          ) : (
            <>
              <Text size="sm" c="dimmed">
                すでにあるライブと違う要素です。取り込むものを選んでください。zip のほうが新しい要素は、最初から選んであります。置き換えるファイルは、取り込む前に退避します。
                {diff.unchangedSongs > 0 && `（変わらない曲: ${diff.unchangedSongs} 曲）`}
              </Text>
              {sections.map((section) => (
                <Stack key={section.title} gap={6}>
                  <Text fw={600} size="sm">
                    {section.title}
                  </Text>
                  {section.elements.map((element) => (
                    <ElementRow key={element.key} element={element} checked={selected.has(element.key)} onChange={(on) => set(element.key, on)} />
                  ))}
                </Stack>
              ))}
            </>
          )}
          <Group justify="space-between">
            <Button size="xs" variant="subtle" disabled={all.length === 0} onClick={() => setSelected(new Set(all.map((e) => e.key)))}>
              すべて選ぶ
            </Button>
            <Group>
              <Button size="xs" variant="default" onClick={onClose}>
                {all.length === 0 ? "閉じる" : "キャンセル"}
              </Button>
              {all.length > 0 && (
                <Button size="xs" loading={busy} disabled={selected.size === 0} onClick={() => onApply([...selected])}>
                  選んだ {selected.size} 件を取り込む
                </Button>
              )}
            </Group>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
