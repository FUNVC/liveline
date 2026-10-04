import { ActionIcon, Badge, Button, Checkbox, Group, Kbd, NumberInput, Select, Stack, Table, Text } from "@mantine/core";
import { IconPlayerPlay } from "@tabler/icons-react";
import { useEffect, useMemo, useState, type RefObject } from "react";
import type { Project } from "./api";
import { rangeSpan, units } from "./edit";
import { formatTime } from "./format";
import { applyAlignment, blockHeads, spans, tapTargets } from "./model";

// 再生を始めるとき、起点より手前から流して聴き取りの準備をする秒数
const LEAD_IN_SEC = 2;

// AI 補正の入力にする、手による単語の開始の打ち込み。Enter で単語の開始位置を打つ
export function Annotator({
  project,
  update,
  playFrom,
  audioRef,
  initialPhrase,
}: {
  project: Project;
  update: (patch: Partial<Project>) => void;
  playFrom: (sec: number) => void;
  audioRef: RefObject<HTMLAudioElement | null>;
  initialPhrase: number | null;
}) {
  const [latencyMs, setLatencyMs] = useState(0);
  const [headsOnly, setHeadsOnly] = useState(false);

  const { lyrics, timings, alignment } = project;
  const taps = project.taps ?? {};
  const wordUnits = useMemo(() => units(lyrics!), [lyrics]);
  // 音節の頭になる文字ごとに打つ。各フレーズの最後に「フレーズの終わり」も入れる（最後の音の長さを AI に推測させない）
  const targets = useMemo(() => tapTargets(lyrics!, { chars: true, ends: true }), [lyrics]);
  // 原本があるときだけ、TextAlive の時刻と、整列後の期待位置との差を見せる
  const original = useMemo(
    () => (timings?.original ? spans(lyrics!, timings.original).flatMap((p) => p.words) : null),
    [lyrics, timings],
  );
  const originalMs = (key: string) => original?.find((w) => w.key === key)?.startMs;
  const expectedMs = (key: string) => {
    const ms = originalMs(key);
    return ms === undefined ? undefined : applyAlignment(alignment, ms);
  };

  const phrases = useMemo(
    () =>
      [...new Set(targets.map((t) => t.phrase))].map((pi) => ({
        pi,
        text: lyrics!.phrases[pi].words.map((w) => w.chars.join("")).join(""),
      })),
    [targets, lyrics],
  );
  const initial = Math.max(phrases.findIndex((p) => p.pi === initialPhrase), 0);
  const [from, setFrom] = useState(initial);
  const [to, setTo] = useState(initial);
  const heads = useMemo(() => blockHeads(lyrics!), [lyrics]);
  const range = headsOnly
    ? targets.filter((t) => heads.has(t.key))
    : targets.filter((t) => t.phrase >= phrases[from]?.pi && t.phrase <= phrases[to]?.pi);
  const untappedHeads = [...heads].filter((k) => taps[k] === undefined).length;
  const next = range.find((t) => taps[t.key] === undefined);

  // 再生中の文字: 打った時刻が再生位置より前で、一番遅く始まる対象。フレーズの終わりを過ぎていれば、どれでもない
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  useEffect(() => {
    let id = 0;
    const tick = () => {
      const now = (audioRef.current?.currentTime ?? 0) * 1000;
      let current: (typeof targets)[number] | null = null;
      for (const t of targets) {
        const ms = taps[t.key];
        if (ms !== undefined && ms <= now && (!current || ms >= taps[current.key])) current = t;
      }
      setPlayingKey(current && !current.end ? current.key : null);
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [audioRef, targets, taps]);

  const setTap = (key: string, ms: number | null) => {
    const { [key]: _, ...rest } = taps;
    update({ taps: ms === null ? rest : { ...rest, [key]: Math.max(0, Math.round(ms)) } });
  };

  // 入力欄にフォーカスがないときだけ、Enter で次の単語に印を付ける
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      const audio = audioRef.current;
      if (!audio) return;
      // 再生・一時停止（Space）は Editor で扱う
      if (e.code === "Enter") {
        e.preventDefault();
        if (next) setTap(next.key, audio.currentTime * 1000 - latencyMs);
      } else if (e.code === "Backspace") {
        e.preventDefault();
        // 次に打つ単語の 1 つ前を消す。全部打ち終えていれば範囲の最後を消す
        const i = next ? range.indexOf(next) : range.length;
        const prev = range[i - 1];
        if (prev) setTap(prev.key, null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // 起点の目安: 原本があれば整列後の位置、AI 補正の結果があればその位置、なければ起点より前で最後に打った単語。どれもなければ曲の頭
  const startSec = () => {
    if (!range[0]) return 0;
    const expected = expectedMs(range[0].key);
    if (expected !== undefined) return expected / 1000;
    if (timings) {
      const [pi, wi] = range[0].key.split("-").map(Number);
      return rangeSpan(timings.confirmed, wordUnits[pi].words[wi])[0] / 1000;
    }
    const before = targets.filter((t) => t.phrase < range[0].phrase && taps[t.key] !== undefined);
    return before.length ? taps[before[before.length - 1].key] / 1000 : 0;
  };

  const options = phrases.map((p, i) => ({ value: String(i), label: `${p.pi}: ${p.text}` }));
  const tapped = range.filter((t) => taps[t.key] !== undefined).length;

  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">
        曲を聴きながら、音節の頭になる文字（小さいかな・っ・ー・記号は前の文字に含め、英数字の単語は頭だけ）の開始を打ちます。
        打った時刻は AI 補正の基準点になります。<Kbd>Enter</Kbd> 次の単語の開始に印 /{" "}
        <Kbd>Backspace</Kbd> 直前の印を取り消す / <Kbd>Space</Kbd> 再生・一時停止。打った数: {tapped} / {range.length}
      </Text>
      {heads.size > 0 && (
        <Group>
          <Text size="sm">
            ブロックの頭（空行のあとの行の最初の単語）: {heads.size - untappedHeads} / {heads.size} 打った。
            前に間奏があることが多く、打つと AI 補正の精度が上がります（打っていないと要確認に出ます）。
          </Text>
          <Checkbox
            size="xs"
            label="ブロックの頭だけを打つ"
            checked={headsOnly}
            onChange={(e) => setHeadsOnly(e.currentTarget.checked)}
          />
        </Group>
      )}
      <Group align="flex-end">
        <Select
          size="xs"
          w={320}
          label="起点（開始フレーズ）"
          disabled={headsOnly}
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
          disabled={headsOnly}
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
        <Button size="xs" onClick={() => playFrom(startSec() - LEAD_IN_SEC)}>
          起点から再生
        </Button>
      </Group>
      <Table stickyHeader verticalSpacing={4}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>単語</Table.Th>
            {original && <Table.Th>原本</Table.Th>}
            <Table.Th>打った位置(ms)</Table.Th>
            {original && <Table.Th>整列後との差(ms)</Table.Th>}
            <Table.Th />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {range.map((t) => {
            const tap = taps[t.key];
            const expected = expectedMs(t.key);
            return (
              <Table.Tr
                key={t.key}
                bg={
                  t.key === playingKey
                    ? "var(--mantine-color-blue-light)"
                    : t === next
                      ? "var(--mantine-color-yellow-light)"
                      : undefined
                }
              >
                <Table.Td c={t.end ? "dimmed" : undefined}>
                  {t.text}
                  {/* 単語の最初の文字の行（キーが 2 つの番号）に、単語全体を添える */}
                  {t.word && t.word !== t.text && t.key.split("-").length === 2 && (
                    <Text span size="xs" c="dimmed" ml={6}>
                      {t.word}
                    </Text>
                  )}
                  {heads.has(t.key) && (
                    <Badge size="xs" color="grape" ml={6}>
                      頭
                    </Badge>
                  )}
                </Table.Td>
                {original && <Table.Td ff="monospace">{originalMs(t.key) === undefined ? "" : formatTime(originalMs(t.key)!)}</Table.Td>}
                <Table.Td>
                  <NumberInput
                    size="xs"
                    w={110}
                    step={10}
                    value={tap ?? ""}
                    onChange={(v) => setTap(t.key, v === "" ? null : Number(v))}
                  />
                </Table.Td>
                {original && <Table.Td>{tap === undefined || expected === undefined ? "" : tap - expected}</Table.Td>}
                <Table.Td>
                  {(tap ?? expected) !== undefined && (
                    <ActionIcon size="sm" variant="subtle" onClick={() => playFrom((tap ?? expected!) / 1000 - 0.5)}>
                      <IconPlayerPlay size={14} />
                    </ActionIcon>
                  )}
                </Table.Td>
              </Table.Tr>
            );
          })}
        </Table.Tbody>
      </Table>
    </Stack>
  );
}
