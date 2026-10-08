import { ActionIcon, Badge, Button, Switch, FileButton, Group, Stack, Table, Text, TextInput, Textarea } from "@mantine/core";
import { IconPlayerPlay } from "@tabler/icons-react";
import { useMemo, useState } from "react";
import { api, type Project } from "../shared/api";
import { withAiSetup } from "../shared/aiSetup";
import { fetchTextAlive } from "./fetchTextAlive";
import { CommitNumber } from "../shared/CommitNumber";
import { formatTime } from "../shared/format";
import { editPhrase, fromPhrases, marked, mergePhrase, splitPhrase } from "./lyricsText";
import { MergeButton, SplitButton } from "./PhraseOps";
import { TextLyricsEditor } from "./TextLyricsEditor";
import { notifyError } from "../shared/notify";
import { applyAlignment, IDENTITY, mergeChorus, normalize, retarget, spans, type Alignment, type TextAliveEntry } from "../shared/model";

// 再生を始めるとき、起点より手前から流す秒数
const LEAD_IN_SEC = 1;

export function LyricsPanel({
  project,
  update,
  playFrom,
  undo,
  canUndo,
}: {
  project: Project;
  update: (patch: Partial<Project>, group?: string) => void;
  playFrom: (sec: number) => void;
  // 楽曲の編集の取り消し（Cmd+Z と同じ）
  undo: () => void;
  canUndo: boolean;
}) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  const { alignment, lyrics, timings } = project;

  // テキストボックスでの歌詞の編集。同じ行を続けて直している間は、1 回の編集として取り消しの履歴にまとめる。
  // 行が消えると同じ番号は別の行を指すので、まとまりの名前に行数を入れて、消えたあとの編集は別のまとまりにする
  const edit = (pi: number, input: string) => {
    if (!lyrics) return;
    const next = editPhrase(lyrics, timings, project.taps ?? {}, pi, input);
    if (next) update(next, `lyrics-edit-${lyrics.phrases.length}-${pi}`);
  };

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
        alignment: IDENTITY,
        chorusSections,
      });
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  // 歌詞を差し替えると、単語の番号で持つ taps は意味を失うので捨てる
  const fromText = async () => {
    if (project.lyrics && !window.confirm("今の歌詞と打ったタイミングを捨てて、歌詞を差し替えます。")) return;
    setBusy(true);
    try {
      const phrases = await withAiSetup(() => api.splitLyrics(text));
      if (!phrases.length) throw new Error("歌詞が空です");
      update({
        textalive: undefined,
        lyrics: fromPhrases(phrases),
        lyricsSource: "text",
        timings: undefined,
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

  // 1 行の中で発音が離れているとき、前半を出しっぱなしにしないよう、単語の手前でフレーズを分ける
  const split = (pi: number, wi: number) => {
    if (!lyrics) return;
    update(splitPhrase(lyrics, project.taps ?? {}, pi, wi));
  };

  const merge = (pi: number) => {
    if (!lyrics) return;
    update(mergePhrase(lyrics, project.taps ?? {}, pi));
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
      {canUndo && (
        <Group>
          <Button size="xs" variant="light" color="gray" onClick={undo}>
            直前の編集を元に戻す
          </Button>
        </Group>
      )}
      {lyrics && project.lyricsSource === "text" && <TextLyricsEditor project={project} update={update} edit={edit} />}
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
                <Table.Th w={80} />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {phrases.map((p, pi) => {
                const sung = lyrics.phrases[pi].sung;
                const inChorus = chorus.some((c) => p.startMs >= c.startMs && p.startMs < c.endMs);
                return (
                  <Table.Tr key={pi} c={sung ? undefined : "dimmed"}>
                    <Table.Td>
                      <Switch
                        size="xs"
                        checked={sung}
                        title="歌でない行（クレジットなど）はオフにする"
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
                      <TextInput
                        size="xs"
                        value={marked(lyrics.phrases[pi].words)}
                        title="文字を消せます。足したり書き換えたりはできません。全部消すと行ごと消えます"
                        onChange={(e) => edit(pi, e.currentTarget.value)}
                      />
                      {p.words.map((w, wi) => (
                        <span key={wi}>
                          {wi > 0 && <SplitButton onClick={() => split(pi, wi)} />}
                          {w.text}
                        </span>
                      ))}
                    </Table.Td>
                    <Table.Td>
                      <Group gap={4} wrap="nowrap">
                        <ActionIcon size="sm" variant="subtle" onClick={() => playFrom(p.startMs / 1000 - LEAD_IN_SEC)}>
                          <IconPlayerPlay size={14} />
                        </ActionIcon>
                        {pi < phrases.length - 1 && <MergeButton onClick={() => merge(pi)} />}
                      </Group>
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
