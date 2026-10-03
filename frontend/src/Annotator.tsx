import { ActionIcon, Button, Group, Kbd, NumberInput, Select, Stack, Table, Text } from "@mantine/core";
import { useEffect, useMemo, useState, type RefObject } from "react";
import type { Project } from "./api";
import { formatTime } from "./format";
import { applyAlignment, spans } from "./model";

// 再生を始めるとき、起点より手前から流して聴き取りの準備をする秒数
const LEAD_IN_SEC = 2;

// AI 補正の精度を測るための、手による正解付け。Space で単語の開始位置を打つ
export function Annotator({
  project,
  update,
  playFrom,
  audioRef,
}: {
  project: Project;
  update: (patch: Partial<Project>) => void;
  playFrom: (sec: number) => void;
  audioRef: RefObject<HTMLAudioElement | null>;
}) {
  const [latencyMs, setLatencyMs] = useState(0);
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(0);

  const { lyrics, timings, alignment } = project;
  const phrases = useMemo(() => spans(lyrics!, timings!.original), [lyrics, timings]);
  const marks = project.groundTruth ?? {};

  const range = phrases.slice(from, to + 1).flatMap((p) => p.words);
  const next = range.find((w) => marks[w.key] === undefined);

  const setMark = (key: string, ms: number | null) => {
    const { [key]: _, ...rest } = marks;
    update({ groundTruth: ms === null ? rest : { ...rest, [key]: Math.max(0, Math.round(ms)) } });
  };

  // 入力欄にフォーカスがないときだけ、Space で次の単語に印を付ける
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      const audio = audioRef.current;
      if (!audio) return;
      if (e.code === "Space") {
        e.preventDefault();
        if (next) setMark(next.key, audio.currentTime * 1000 - latencyMs);
      } else if (e.code === "Backspace") {
        e.preventDefault();
        const last = [...range].reverse().find((w) => marks[w.key] !== undefined);
        if (last) setMark(last.key, null);
      } else if (e.code === "KeyP") {
        if (audio.paused) audio.play();
        else audio.pause();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const expectedMs = (originalMs: number) => applyAlignment(alignment, originalMs);
  const label = (i: number) => `${i}: ${phrases[i].text}（${formatTime(phrases[i].startMs)}）`;

  const options = phrases.map((_, i) => ({ value: String(i), label: label(i) }));

  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">
        AI 補正の精度を測るための、手による正解付けです。<Kbd>Space</Kbd> 次の単語の開始に印 / <Kbd>Backspace</Kbd>{" "}
        直前の印を取り消す / <Kbd>P</Kbd> 再生・一時停止。付けた数:{" "}
        {range.filter((w) => marks[w.key] !== undefined).length} / {range.length}
      </Text>
      <Group align="flex-end">
        <Select
          size="xs"
          w={320}
          label="起点（開始フレーズ）"
          data={options}
          value={String(from)}
          allowDeselect={false}
          searchable
          onChange={(v) => {
            const n = Number(v);
            setFrom(n);
            if (to < n) setTo(n);
          }}
        />
        <Select
          size="xs"
          w={320}
          label="終了フレーズ"
          data={options.filter((_, i) => i >= from)}
          value={String(to)}
          allowDeselect={false}
          searchable
          onChange={(v) => setTo(Number(v))}
        />
        <NumberInput
          size="xs"
          w={140}
          label="タップの遅れ補正"
          suffix=" ms"
          step={10}
          value={latencyMs}
          onChange={(v) => setLatencyMs(Number(v) || 0)}
        />
        <Button size="xs" onClick={() => range[0] && playFrom(expectedMs(range[0].startMs) / 1000 - LEAD_IN_SEC)}>
          起点から再生
        </Button>
      </Group>
      <Table stickyHeader verticalSpacing={4}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>単語</Table.Th>
            <Table.Th>原本</Table.Th>
            <Table.Th>正解(ms)</Table.Th>
            <Table.Th>整列後との差(ms)</Table.Th>
            <Table.Th />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {range.map((w) => {
            const mark = marks[w.key];
            return (
              <Table.Tr key={w.key} bg={w === next ? "var(--mantine-color-yellow-light)" : undefined}>
                <Table.Td>{w.text}</Table.Td>
                <Table.Td ff="monospace">{formatTime(w.startMs)}</Table.Td>
                <Table.Td>
                  <NumberInput
                    size="xs"
                    w={110}
                    step={10}
                    value={mark ?? ""}
                    onChange={(v) => setMark(w.key, v === "" ? null : Number(v))}
                  />
                </Table.Td>
                <Table.Td>{mark === undefined ? "" : mark - expectedMs(w.startMs)}</Table.Td>
                <Table.Td>
                  <ActionIcon size="sm" variant="subtle" onClick={() => playFrom((mark ?? expectedMs(w.startMs)) / 1000 - 0.5)}>
                    ▶
                  </ActionIcon>
                </Table.Td>
              </Table.Tr>
            );
          })}
        </Table.Tbody>
      </Table>
    </Stack>
  );
}
