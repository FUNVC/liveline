import type { Project } from "./api";
import { rangeSpan, units, type CharRange } from "./edit";
import { applyAlignment, tapTargets, type Lyrics, type TapTarget, type Timing } from "./model";

// この信頼度未満の単語は要確認
export const LOW_CONFIDENCE = 0.5;

// タイムラインに、出どころごとに並べる段。確定値（編集・出力に使う値）とは別に、読み取り専用で出す
export type LaneBlock = {
  key: string;
  range: CharRange;
  text: string;
  startMs: number;
  endMs: number;
  sung: boolean;
  low?: boolean; // 信頼度が低い（要確認）
};

export type Lane = { id: string; label: string; color: string; blocks: LaneBlock[] };

export type GroupId = "textalive" | "taps" | "ai";

export type LaneGroup = { id: GroupId; label: string; lanes: Lane[] };

type Colors = [phrase: string, word: string, char: string];

const TEXTALIVE_COLORS: Colors = ["#d0ebff", "#c5f6fa", "#e3fafc"];
const AI_COLORS: Colors = ["#e5dbff", "#d0bfff", "#e9e0ff"];
const TAP_COLORS = ["#ffe8cc", "#ffd8a8", "#fff0db"];
export const LOW_COLOR = "#ffb3b3";

// 文字ごとのタイミングから、フレーズ・単語・文字の 3 段を作る。onlySung なら歌でない行は出さない
export function timingLanes(
  lyrics: Lyrics,
  timings: Timing[],
  colors: Colors,
  options: { onlySung?: boolean; confidence?: Record<string, number> } = {},
): Lane[] {
  const lanes: Lane[] = [
    { id: "phrase", label: "フレーズ", color: colors[0], blocks: [] },
    { id: "word", label: "単語", color: colors[1], blocks: [] },
    { id: "char", label: "文字", color: colors[2], blocks: [] },
  ];
  units(lyrics).forEach((p, pi) => {
    const phrase = lyrics.phrases[pi];
    if (options.onlySung && !phrase.sung) return;
    const chars = phrase.words.flatMap((w) => w.chars);
    const block = (key: string, range: CharRange, low?: boolean): LaneBlock => {
      const [startMs, endMs] = rangeSpan(timings, range);
      const text = chars.slice(range.from - p.range.from, range.to - p.range.from).join("");
      return { key, range, text, startMs, endMs, sung: phrase.sung, low };
    };
    lanes[0].blocks.push(block(`${pi}`, p.range));
    p.words.forEach((range, wi) => {
      const key = `${pi}-${wi}`;
      const confidence = options.confidence?.[key];
      lanes[1].blocks.push(block(key, range, confidence !== undefined && confidence < LOW_CONFIDENCE));
      for (let i = range.from; i < range.to; i++) lanes[2].blocks.push(block(`${key}-${i}`, { from: i, to: i + 1 }));
    });
  });
  return lanes;
}

// 見本タップのフレーズ・単語・文字の 3 段。終わりは、単語と文字が次の対象の開始、フレーズの最後の単語（とその最後の文字）が
// 「フレーズの終わり」のタップ。次がまだ打たれていなければ、開始だけの印にする
export function tapLanes(lyrics: Lyrics, taps: Record<string, number>): Lane[] {
  const lanes: Lane[] = [
    { id: "phrase", label: "フレーズ", color: TAP_COLORS[0], blocks: [] },
    { id: "word", label: "単語", color: TAP_COLORS[1], blocks: [] },
    { id: "char", label: "文字", color: TAP_COLORS[2], blocks: [] },
  ];
  const us = units(lyrics);
  const targets = tapTargets(lyrics, { chars: true });
  const phrases = [...new Set(targets.map((t) => t.phrase))];
  for (const pi of phrases) {
    const endTap = taps[`${pi}-end`];
    // 単語のキー（"フレーズ番号-単語番号"）ごとの、文字の対象
    const byWord = new Map<string, TapTarget[]>();
    for (const t of targets.filter((x) => x.phrase === pi)) {
      const wordKey = t.key.split("-").slice(0, 2).join("-");
      byWord.set(wordKey, [...(byWord.get(wordKey) ?? []), t]);
    }
    const wordKeys = [...byWord.keys()];
    const starts: number[] = [];
    wordKeys.forEach((wordKey, i) => {
      const start = taps[wordKey];
      if (start === undefined) return;
      starts.push(start);
      const nextStart = i + 1 < wordKeys.length ? taps[wordKeys[i + 1]] : endTap;
      const endMs = Math.max(nextStart ?? start, start);
      const wordRange = us[pi].words[Number(wordKey.split("-")[1])];
      const own = byWord.get(wordKey)!;
      lanes[1].blocks.push({
        key: wordKey,
        range: wordRange,
        text: own[0].word ?? own[0].text,
        startMs: start,
        endMs,
        sung: true,
      });
      own.forEach((t, j) => {
        const charStart = taps[t.key];
        if (charStart === undefined) return;
        const next = own[j + 1];
        const charEnd = next ? taps[next.key] : endMs;
        const from = wordRange.from + (t.charIndex ?? 0);
        lanes[2].blocks.push({
          key: t.key,
          range: { from, to: from + 1 },
          text: t.text,
          startMs: charStart,
          endMs: Math.max(charEnd ?? charStart, charStart),
          sung: true,
        });
      });
    });
    if (starts.length || endTap !== undefined) {
      const startMs = starts.length ? Math.min(...starts) : endTap;
      lanes[0].blocks.push({
        key: `${pi}`,
        range: us[pi].range,
        text: lyrics.phrases[pi].words.map((w) => w.chars.join("")).join(""),
        startMs,
        endMs: Math.max(endTap ?? startMs, startMs),
        sung: true,
      });
    }
  }
  return lanes;
}

export function sourceGroups(project: Project): LaneGroup[] {
  const { lyrics, timings, alignment, taps, ai } = project;
  if (!lyrics) return [];
  const groups: LaneGroup[] = [];
  if (timings?.original) {
    // 原本は TextAlive の時刻なので、確定値と見比べられるよう、整列をかけたローカル時刻で出す
    const local = timings.original.map(([s, e]): Timing => [applyAlignment(alignment, s), applyAlignment(alignment, e)]);
    groups.push({ id: "textalive", label: "TextAlive（原本）", lanes: timingLanes(lyrics, local, TEXTALIVE_COLORS) });
  }
  const tapCount = Object.keys(taps ?? {}).length;
  if (taps && tapCount) {
    groups.push({ id: "taps", label: `見本タップ（${tapCount}）`, lanes: tapLanes(lyrics, taps) });
  }
  if (ai) {
    groups.push({
      id: "ai",
      label: "AI 補正（最新）",
      lanes: timingLanes(lyrics, ai.candidate, AI_COLORS, { onlySung: true, confidence: ai.confidence }),
    });
  }
  return groups;
}
