import { ActionIcon, Button, Group, Kbd, NumberInput, Select, Stack, Table, Text } from "@mantine/core";
import { IconPlayerPlay } from "@tabler/icons-react";
import { useEffect, useMemo, useState, type RefObject } from "react";
import type { Project } from "../shared/api";
import { rangeSpan, units } from "../timing/edit";
import { formatTime } from "../shared/format";
import { applyAlignment, spans, tapTargets } from "../shared/model";
import { isTypingTarget } from "../timing/shortcuts";
import { timingsAfterTaps } from "../timing/timingsFromTaps";

// 再生を始めるとき、起点より手前から流して聴き取りの準備をする秒数
const LEAD_IN_SEC = 2;

// 曲を聴きながら、Enter で音節の頭と各フレーズの終わりを打つ。歌声に合わせた補正と確定値の作成は「歌詞タイミング補正」で行う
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
  const { lyrics, timings, alignment } = project;
  const taps = project.taps ?? {};
  const wordUnits = useMemo(() => units(lyrics!), [lyrics]);
  // 音節の頭になる文字ごとに打つ。各フレーズの最後に「フレーズの終わり」も入れる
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
  const range = targets.filter((t) => t.phrase >= phrases[from]?.pi && t.phrase <= phrases[to]?.pi);
  // 最後に打った対象より後の未入力を優先する。範囲の先頭付近に打ち漏らしが残っていても、そこへは戻らない
  // （戻ると、曲の先の方を聴きながら打った時刻が、先頭付近の別のフレーズに入ってしまう）。
  // 後ろに未入力がなければ、範囲内の最初の未入力を使う
  const lastTapped = range.findLastIndex((t) => taps[t.key] !== undefined);
  const next =
    range.slice(lastTapped + 1).find((t) => taps[t.key] === undefined) ?? range.find((t) => taps[t.key] === undefined);
  // 次に打った対象より時刻が遅い対象。順序が入れ替わっている境目で、この前後に打つ場所の間違いがある
  const reversed = useMemo(() => {
    const result = new Set<string>();
    const tappedTargets = targets.filter((t) => taps[t.key] !== undefined);
    tappedTargets.forEach((t, i) => {
      const following = tappedTargets[i + 1];
      if (following && taps[t.key] > taps[following.key]) result.add(t.key);
    });
    return result;
  }, [targets, taps]);

  // タップを変えるときは、確定値にも同じ変更を入れる（元に戻すも、1 回で両方戻る）
  const updateTaps = (next: Record<string, number>) => update({ taps: next, timings: timingsAfterTaps(lyrics!, timings, taps, next) });

  const clearRange = () => {
    const rest = { ...taps };
    for (const t of range) delete rest[t.key];
    updateTaps(rest);
  };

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
      setPlayingKey(current && current.kind !== "end" ? current.key : null);
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [audioRef, targets, taps]);

  const setTap = (key: string, ms: number | null) => {
    const { [key]: _, ...rest } = taps;
    updateTaps(ms === null ? rest : { ...rest, [key]: Math.max(0, Math.round(ms)) });
  };

  // 入力欄にフォーカスがないときだけ、Enter で次の単語に印を付ける
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e)) return;
      const audio = audioRef.current;
      if (!audio) return;
      // 再生・一時停止（Space）は Editor で扱う
      if (e.code === "Enter") {
        e.preventDefault();
        if (next) setTap(next.key, audio.currentTime * 1000);
      } else if (e.code === "Backspace") {
        e.preventDefault();
        // 最後に打った対象を消す
        const last = range[lastTapped];
        if (last) setTap(last.key, null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // 起点の目安: 原本があれば整列後の位置、確定値があればその位置、なければ起点より前で最後に打った単語。どれもなければ曲の頭
  const startSec = () => {
    if (!range[0]) return 0;
    const expected = expectedMs(range[0].key);
    if (expected !== undefined) return expected / 1000;
    // 範囲の先頭はフレーズの最初の単語なので、フレーズの終わりにはならない
    const first = range[0];
    if (timings && first.kind !== "end") return rangeSpan(timings.confirmed, wordUnits[first.phrase].words[first.wordIndex])[0] / 1000;
    const before = targets.filter((t) => t.phrase < range[0].phrase && taps[t.key] !== undefined);
    return before.length ? taps[before[before.length - 1].key] / 1000 : 0;
  };

  const options = phrases.map((p, i) => ({ value: String(i), label: `${p.pi}: ${p.text}` }));
  const tapped = range.filter((t) => taps[t.key] !== undefined).length;

  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">
        曲を聴きながら、音節の頭になる文字（小さいかな・っ・ー・記号は前の文字に含め、英数字の単語は頭だけ）の開始を打ちます。
        打った時刻を歌声に合わせて補正し、確定値を作ります。<Kbd>Enter</Kbd> 次の単語の開始に印 /{" "}
        <Kbd>Backspace</Kbd> 直前の印を取り消す / <Kbd>Space</Kbd> 再生・一時停止。打った数: {tapped} / {range.length}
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
        <Button size="xs" onClick={() => playFrom(startSec() - LEAD_IN_SEC)}>
          起点から再生
        </Button>
        <Button
          size="xs"
          color="red"
          variant="light"
          disabled={tapped === 0}
          onClick={() => window.confirm(`範囲の打った位置 ${tapped} 件を消します。よろしいですか？`) && clearRange()}
        >
          範囲の打った位置を消す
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
                <Table.Td c={reversed.has(t.key) ? "red" : t.kind === "end" ? "dimmed" : undefined}>
                  {t.text}
                  {reversed.has(t.key) && (
                    <Text span size="xs" ml={6}>
                      次に打った位置より遅い
                    </Text>
                  )}
                  {/* 単語の最初の文字の行に、単語全体を添える */}
                  {t.kind === "word" && t.word !== t.text && (
                    <Text span size="xs" c="dimmed" ml={6}>
                      {t.word}
                    </Text>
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
