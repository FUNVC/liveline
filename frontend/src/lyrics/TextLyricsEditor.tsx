import { Checkbox, Group, Stack, Text, TextInput } from "@mantine/core";
import { useEffect, useState } from "react";
import { api, type Project } from "../shared/api";
import { marked, mergePhrase, reflow, SEPARATOR, splitPhrase } from "./lyricsText";
import { MergeButton, SplitButton } from "./PhraseOps";

// テキストで取り込んだ歌詞の、単語の区切りと読みの調整。区切りは「|」の位置で直し、読みは単語ごとに上書きする
export function TextLyricsEditor({
  project,
  update,
}: {
  project: Project;
  update: (patch: Partial<Project>) => void;
}) {
  const lyrics = project.lyrics!;
  const [autoReadings, setAutoReadings] = useState<string[]>([]);

  // 区切りを直すたびに保存と問い合わせが走らないよう、少し待ってから読みを取得する
  const texts = lyrics.phrases.flatMap((p) => p.words.map((w) => w.chars.join("")));
  const key = texts.join("\n");
  useEffect(() => {
    const timer = setTimeout(() => {
      api.lyricsReadings(texts).then(setAutoReadings).catch(() => setAutoReadings([]));
    }, 300);
    return () => clearTimeout(timer);
  }, [key]);

  const withPhrase = (pi: number, phrase: Partial<(typeof lyrics.phrases)[number]>) => ({
    lyrics: { phrases: lyrics.phrases.map((p, i) => (i === pi ? { ...p, ...phrase } : p)) },
  });

  const setBoundaries = (pi: number, input: string) => {
    const words = reflow(lyrics.phrases[pi].words, input);
    if (!words) return;
    // 単語の番号が変わるので、このフレーズの打ったタイミングは捨てる。2 回に分けて更新すると片方が上書きされる
    const taps = Object.fromEntries(Object.entries(project.taps ?? {}).filter(([k]) => !k.startsWith(`${pi}-`)));
    update({ ...withPhrase(pi, { words }), taps });
  };

  const split = (pi: number, wi: number) => update(splitPhrase(lyrics, project.taps ?? {}, pi, wi));
  const merge = (pi: number) => update(mergePhrase(lyrics, project.taps ?? {}, pi));

  const setReading = (pi: number, wi: number, reading: string) => {
    const words = lyrics.phrases[pi].words.map((w, i) => {
      if (i !== wi) return w;
      const { reading: _, ...rest } = w;
      return reading ? { ...rest, reading } : rest;
    });
    update(withPhrase(pi, { words }));
  };

  let index = 0;
  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">
        「頭」は空行のあとの行（ブロックの頭）で、取り込み時に空行から付きます。単語の区切りは「{SEPARATOR}」を消すと結合、入れると分割します（区切り以外の文字は直せません）。読みは、自動の読みが違う単語だけ
        ひらがなで入力します。区切りを直したフレーズは、打ったタイミングが消えます。
      </Text>
      {lyrics.phrases.map((phrase, pi) => (
        <Stack key={pi} gap={4}>
          <Group gap="xs" wrap="nowrap">
            <Checkbox
              size="xs"
              checked={phrase.sung}
              title="歌でない行はチェックを外す"
              onChange={(e) => update(withPhrase(pi, { sung: e.currentTarget.checked }))}
            />
            <Checkbox
              size="xs"
              label="頭"
              checked={phrase.blockStart ?? false}
              title="ブロックの頭（Aメロ・サビの頭など、空行のあとの行）。見本タップで打つ目安になる"
              onChange={(e) => update(withPhrase(pi, { blockStart: e.currentTarget.checked }))}
            />
            <TextInput
              size="xs"
              style={{ flex: 1 }}
              value={marked(phrase.words)}
              onChange={(e) => setBoundaries(pi, e.currentTarget.value)}
            />
            {pi < lyrics.phrases.length - 1 && <MergeButton onClick={() => merge(pi)} />}
          </Group>
          <Group gap={6} ml={28}>
            {phrase.words.map((w, wi) => {
              const auto = autoReadings[index++] ?? "";
              return (
                <Group key={wi} gap={0} wrap="nowrap" align="flex-end">
                  {wi > 0 && <SplitButton onClick={() => split(pi, wi)} />}
                  <Stack gap={0} align="center">
                  <Text size="xs">{w.chars.join("")}</Text>
                  <TextInput
                    size="xs"
                    w={90}
                    placeholder={auto}
                    value={w.reading ?? ""}
                    onChange={(e) => setReading(pi, wi, e.currentTarget.value)}
                  />
                  </Stack>
                </Group>
              );
            })}
          </Group>
        </Stack>
      ))}
    </Stack>
  );
}
