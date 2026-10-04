import { ActionIcon, Badge, Button, Checkbox, FileButton, Group, Stack, Table, Text, TextInput, Textarea } from "@mantine/core";
import { IconPlayerPlay } from "@tabler/icons-react";
import { useMemo, useState } from "react";
import { api, type Project } from "./api";
import { fetchTextAlive } from "./fetchTextAlive";
import { CommitNumber } from "./CommitNumber";
import { formatTime } from "./format";
import { fromPhrases } from "./lyricsText";
import { TextLyricsEditor } from "./TextLyricsEditor";
import { notifyError } from "./notify";
import { applyAlignment, IDENTITY, mergeChorus, normalize, retarget, spans, type Alignment, type TextAliveEntry } from "./model";

// 再生を始めるとき、起点より手前から流す秒数
const LEAD_IN_SEC = 1;

export function LyricsPanel({
  project,
  update,
  playFrom,
}: {
  project: Project;
  update: (patch: Partial<Project>) => void;
  playFrom: (sec: number) => void;
}) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  const { alignment, lyrics, timings } = project;

  const phrases = useMemo(
    () => (lyrics && timings ? spans(lyrics, timings.confirmed) : []),
    [lyrics, timings],
  );
  const chorus = useMemo(
    () =>
      mergeChorus(project.chorusSections ?? []).map((c) => ({
        startMs: applyAlignment(alignment, c.startMs),
        endMs: applyAlignment(alignment, c.endMs),
      })),
    [project.chorusSections, alignment],
  );

  const run = async (load: () => Promise<TextAliveEntry>) => {
    setBusy(true);
    try {
      const entry = await load();
      const { lyrics, original, chorusSections } = normalize(entry);
      update({
        textalive: entry,
        lyrics,
        lyricsSource: "textalive",
        timings: { original, confirmed: original },
        ai: undefined,
        alignment: IDENTITY,
        chorusSections,
      });
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  // 歌詞を差し替えると、単語の番号で持つ taps や AI の結果は意味を失うので捨てる
  const fromText = async () => {
    if (project.lyrics && !window.confirm("今の歌詞、打ったタイミング、AI 補正の結果を捨てて、歌詞を差し替えます。")) return;
    setBusy(true);
    try {
      const phrases = await api.splitLyrics(text);
      if (!phrases.length) throw new Error("歌詞が空です");
      update({
        textalive: undefined,
        lyrics: fromPhrases(phrases),
        lyricsSource: "text",
        timings: undefined,
        ai: undefined,
        taps: undefined,
        alignment: IDENTITY,
        chorusSections: undefined,
      });
      setText("");
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  const setAlignment = (next: Alignment) => {
    if (!timings) return;
    update({
      alignment: next,
      timings: { ...timings, confirmed: retarget(timings.confirmed, alignment, next) },
    });
  };

  const toggleSung = (pi: number, sung: boolean) => {
    if (!lyrics) return;
    update({ lyrics: { phrases: lyrics.phrases.map((p, i) => (i === pi ? { ...p, sung } : p)) } });
  };

  return (
    <Stack gap="md">
      <Group align="flex-end">
        <TextInput
          size="xs"
          w={440}
          label="曲の URL"
          placeholder="textalive.jp/songs/… または piapro.jp/t/…"
          value={url}
          onChange={(e) => setUrl(e.currentTarget.value)}
        />
        <Button size="xs" disabled={busy || !url} loading={busy} onClick={() => run(() => fetchTextAlive(url))}>
          URL から取り込む
        </Button>
        <FileButton
          accept="application/json,.json"
          onChange={(file) => file && run(async () => JSON.parse(await file.text()))}
        >
          {(props) => (
            <Button size="xs" variant="light" disabled={busy} {...props}>
              保存済みの JSON から取り込む
            </Button>
          )}
        </FileButton>
      </Group>
      <Group align="flex-end">
        <Textarea
          size="xs"
          w={440}
          label="歌詞のテキストから作る（1 行が 1 フレーズ）"
          autosize
          minRows={2}
          maxRows={8}
          value={text}
          onChange={(e) => setText(e.currentTarget.value)}
        />
        <Button size="xs" disabled={busy || !text.trim()} loading={busy} onClick={fromText}>
          テキストから取り込む
        </Button>
      </Group>
      {lyrics && project.lyricsSource === "text" && <TextLyricsEditor project={project} update={update} />}
      {lyrics && timings && (
        <>
          <Group align="flex-end">
            <CommitNumber
              label="オフセット"
              suffix=" ms"
              step={10}
              value={alignment.offsetMs}
              onCommit={(offsetMs) => setAlignment({ ...alignment, offsetMs })}
            />
            <CommitNumber
              label="伸縮率"
              suffix=" %"
              step={0.01}
              decimalScale={4}
              value={Number((alignment.scale * 100).toFixed(4))}
              onCommit={(percent) => percent > 0 && setAlignment({ ...alignment, scale: percent / 100 })}
            />
            <Button size="xs" variant="default" onClick={() => setAlignment(IDENTITY)}>
              リセット
            </Button>
            {chorus.length > 0 && (
              <Text size="sm" c="dimmed">
                サビ: {chorus.map((c) => `${formatTime(c.startMs)}〜${formatTime(c.endMs)}`).join(" / ")}
              </Text>
            )}
          </Group>
          <Table stickyHeader highlightOnHover verticalSpacing={4}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th w={50}>歌</Table.Th>
                <Table.Th w={90}>開始</Table.Th>
                <Table.Th>歌詞</Table.Th>
                <Table.Th w={50} />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {phrases.map((p, pi) => {
                const sung = lyrics.phrases[pi].sung;
                const inChorus = chorus.some((c) => p.startMs >= c.startMs && p.startMs < c.endMs);
                return (
                  <Table.Tr key={pi} c={sung ? undefined : "dimmed"}>
                    <Table.Td>
                      <Checkbox
                        size="xs"
                        checked={sung}
                        title="歌でない行（クレジットなど）はチェックを外す"
                        onChange={(e) => toggleSung(pi, e.currentTarget.checked)}
                      />
                    </Table.Td>
                    <Table.Td ff="monospace">{formatTime(p.startMs)}</Table.Td>
                    <Table.Td>
                      {inChorus && (
                        <Badge size="xs" color="pink" mr={6}>
                          サビ
                        </Badge>
                      )}
                      {p.text}
                    </Table.Td>
                    <Table.Td>
                      <ActionIcon size="sm" variant="subtle" onClick={() => playFrom(p.startMs / 1000 - LEAD_IN_SEC)}>
                        <IconPlayerPlay size={14} />
                      </ActionIcon>
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </>
      )}
    </Stack>
  );
}
