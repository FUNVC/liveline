import { ActionIcon, Button, Group, NumberInput, Stack, Table, Text } from "@mantine/core";
import { useMemo, useState } from "react";
import type { Project } from "./api";
import { rangeSpan, units, type CharRange } from "./edit";
import { formatTime } from "./format";
import { LOW_CONFIDENCE } from "./Timeline";
import type { Timing } from "./model";
import type { useAlignJob } from "./useAlignJob";

// Whisper の単語開始が実際より早く出る分の既定値（バックエンドの既定と同じ）
const DEFAULT_BIAS_MS = 340;

const replaceRange = (base: Timing[], from: Timing[], r: CharRange): Timing[] =>
  base.map((t, i) => (i >= r.from && i < r.to ? from[i] : t));

export function AiPanel({
  project,
  update,
  align,
  selection,
  onSelect,
  playFrom,
  onTap,
}: {
  project: Project;
  update: (patch: Partial<Project>) => void;
  align: ReturnType<typeof useAlignJob>;
  selection: CharRange | null;
  onSelect: (range: CharRange) => void;
  playFrom: (sec: number) => void;
  onTap: (phrase: number) => void;
}) {
  const [bias, setBias] = useState<number | string>(project.ai?.biasMs ?? DEFAULT_BIAS_MS);
  const { lyrics, timings, ai } = project;

  const wordUnits = useMemo(
    () => (lyrics ? units(lyrics).flatMap((p, pi) => p.words.map((range, wi) => ({ key: `${pi}-${wi}`, range, pi, wi }))) : []),
    [lyrics],
  );

  if (!lyrics) return <Text c="dimmed">歌詞を取り込むと実行できます。</Text>;
  const { confirmed, candidate } = timings ?? {};

  const differing = candidate && confirmed
    ? wordUnits.filter(({ range }) => {
        const a = rangeSpan(candidate, range);
        const b = rangeSpan(confirmed, range);
        return a[0] !== b[0] || a[1] !== b[1];
      }).length
    : 0;

  const flagged = ai && confirmed
    ? wordUnits
        .filter(({ key }) => (ai.confidence[key] ?? 1) < LOW_CONFIDENCE)
        .map((w) => ({ ...w, startMs: rangeSpan(confirmed, w.range)[0], confidence: ai.confidence[w.key] }))
    : [];

  const setTimings = (next: { confirmed?: Timing[]; candidate?: Timing[] | null }) => {
    const { candidate: nextCandidate, ...rest } = next;
    const merged = { ...timings!, ...rest };
    if (nextCandidate === null) delete merged.candidate;
    else if (nextCandidate) merged.candidate = nextCandidate;
    update({ timings: merged });
  };

  return (
    <Stack gap="md">
      <Group align="flex-end">
        <NumberInput
          size="xs"
          w={170}
          label="Whisper の時刻の補正"
          description="Whisper は単語の開始を早めに出します"
          suffix=" ms"
          step={10}
          value={bias}
          onChange={setBias}
        />
        {align.running ? (
          <>
            <Button size="xs" loading>
              {align.stage}
            </Button>
            <Button size="xs" variant="default" onClick={align.cancel}>
              取り消す
            </Button>
          </>
        ) : (
          <Button size="xs" onClick={() => align.start(Number(bias) || 0)}>
            AI 補正を実行
          </Button>
        )}
      </Group>
      {project.lyricsSource === "text" ? (
        <Text size="sm" c="dimmed">
          音源からボーカルを分離し、Whisper の認識結果と歌声に歌詞を割り当てます。「見本タップ」で打った単語（現在{" "}
          {Object.keys(project.taps ?? {}).length} 語）が基準点になり、そのまま確定値になります。
          初回は数十秒〜数分かかります。最初の結果は確定値になり、2 回目からは確定値には入らず、タイムラインの「AI 候補」の段に出ます。
          要確認の単語の近くを打ち足して、もう一度実行すると精度が上がります。
        </Text>
      ) : (
        <Text size="sm" c="dimmed">
          音源からボーカルを分離し、Whisper で歌詞を聞き取って、取り込んだ歌詞と対応づけます。
          初回は数十秒〜数分かかります（2 回目以降は補正の値を変えても数秒です）。結果は確定値には入らず、タイムラインの「AI 候補」の段に出ます。
        </Text>
      )}
      {ai && (
        <Text size="sm">
          {project.lyricsSource === "text"
            ? `Whisper と対応した単語: ${ai.matched} / ${ai.words}`
            : `Whisper と対応した単語: ${ai.matched} / ${ai.words}。推定した整列: ローカル = TextAlive × ${ai.estimated.scale.toFixed(4)} + ${ai.estimated.offsetMs} ms`}
        </Text>
      )}
      {candidate && confirmed && (
        <Group>
          <Text size="sm">確定値と違う候補: {differing} 語</Text>
          <Button size="xs" onClick={() => setTimings({ confirmed: candidate })}>
            すべて採用
          </Button>
          <Button
            size="xs"
            variant="light"
            disabled={!selection}
            onClick={() => selection && setTimings({ confirmed: replaceRange(confirmed, candidate, selection) })}
          >
            選択範囲を採用
          </Button>
          <Button
            size="xs"
            variant="light"
            color="gray"
            disabled={!selection}
            onClick={() => selection && setTimings({ candidate: replaceRange(candidate, confirmed, selection) })}
          >
            選択範囲を不採用
          </Button>
          <Button size="xs" variant="light" color="gray" onClick={() => setTimings({ candidate: null })}>
            すべて不採用
          </Button>
        </Group>
      )}
      {ai && (
        <>
          <Text size="sm" fw={600}>
            要確認の単語（信頼度 {LOW_CONFIDENCE} 未満）: {flagged.length} 語
          </Text>
          <Table stickyHeader highlightOnHover verticalSpacing={2}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th w={90}>開始</Table.Th>
                <Table.Th>単語</Table.Th>
                <Table.Th w={80}>信頼度</Table.Th>
                <Table.Th w={50} />
                {project.lyricsSource === "text" && <Table.Th w={80} />}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {flagged.map((w) => (
                <Table.Tr key={w.key} onClick={() => onSelect(w.range)} style={{ cursor: "pointer" }}>
                  <Table.Td ff="monospace">{formatTime(w.startMs)}</Table.Td>
                  <Table.Td>{lyrics.phrases[w.pi].words[w.wi].chars.join("")}</Table.Td>
                  <Table.Td>{w.confidence.toFixed(2)}</Table.Td>
                  <Table.Td>
                    <ActionIcon
                      size="sm"
                      variant="subtle"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelect(w.range);
                        playFrom(w.startMs / 1000 - 1);
                      }}
                    >
                      ▶
                    </ActionIcon>
                  </Table.Td>
                  {project.lyricsSource === "text" && (
                    <Table.Td>
                      <Button
                        size="compact-xs"
                        variant="light"
                        onClick={(e) => {
                          e.stopPropagation();
                          onTap(w.pi);
                        }}
                      >
                        打つ
                      </Button>
                    </Table.Td>
                  )}
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </>
      )}
    </Stack>
  );
}
