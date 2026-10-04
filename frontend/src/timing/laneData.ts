import type { Project } from "../shared/api";
import { rangeSpan, sameRange, units, type CharRange } from "./edit";
import { timingsFromTaps } from "./timingsFromTaps";
import type { Correction } from "./correct";
import { applyAlignment, tapTargets, type Lyrics, type TapTarget, type Timing } from "../shared/model";
import type { CheckResult } from "@textalive/shared";

// タイムラインに、出どころごとに並べる段。確定値（編集・出力に使う値）とは別に、読み取り専用で出す
export type LaneBlock = {
  key: string;
  // 確定値の範囲。ブロックをクリックしたときの選択に使う
  range?: CharRange;
  text: string;
  startMs: number;
  endMs: number;
  sung: boolean;
  low?: boolean; // 要確認
  done?: boolean; // 確定値にすでに同じ値で入っている
  mark?: boolean; // 幅のない印（時刻だけを示す）。text は印の横に出す
};

export type Lane = { id: string; label: string; color: string; blocks: LaneBlock[] };

export type GroupId = "textalive" | "taps" | "vocal" | "corrected";

export type LaneGroup = { id: GroupId; label: string; lanes: Lane[] };

type Colors = [phrase: string, word: string, char: string];

const TEXTALIVE_COLORS: Colors = ["#d0ebff", "#c5f6fa", "#e3fafc"];
const TAP_COLORS: Colors = ["#ffe8cc", "#ffd8a8", "#fff0db"];
const CORRECTED_COLORS: Colors = ["#d3f9d8", "#b2f2bb", "#ebfbee"];
export const LOW_COLOR = "#ffb3b3";

// 文字ごとのタイミングから、フレーズ・単語・文字の 3 段を作る。onlySung なら歌でない行は出さない
export function timingLanes(
  lyrics: Lyrics,
  timings: Timing[],
  colors: Colors,
  options: { onlySung?: boolean } = {},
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
    const block = (key: string, range: CharRange): LaneBlock => {
      const [startMs, endMs] = rangeSpan(timings, range);
      const text = chars.slice(range.from - p.range.from, range.to - p.range.from).join("");
      return { key, range, text, startMs, endMs, sung: phrase.sung };
    };
    lanes[0].blocks.push(block(`${pi}`, p.range));
    p.words.forEach((range, wi) => {
      const key = `${pi}-${wi}`;
      lanes[1].blocks.push(block(key, range));
      for (let i = range.from; i < range.to; i++) lanes[2].blocks.push(block(`${key}-${i}`, { from: i, to: i + 1 }));
    });
  });
  return lanes;
}

// 見本タップのフレーズ・単語・文字の 3 段。終わりは、単語と文字が次の対象の開始、フレーズの最後の単語（とその最後の文字）が
// 「フレーズの終わり」のタップ。次がまだ打たれていなければ、開始だけの印にする。low のキーのタップは要確認の色にする
export function tapLanes(
  lyrics: Lyrics,
  taps: Record<string, number>,
  {
    colors = TAP_COLORS,
    low = new Set<string>(),
    done = () => false,
  }: { colors?: Colors; low?: Set<string>; done?: (range: CharRange) => boolean } = {},
): Lane[] {
  const lanes: Lane[] = [
    { id: "phrase", label: "フレーズ", color: colors[0], blocks: [] },
    { id: "word", label: "単語", color: colors[1], blocks: [] },
    { id: "char", label: "文字", color: colors[2], blocks: [] },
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
        low: low.has(wordKey),
        done: done(wordRange),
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
          low: low.has(t.key),
          done: done({ from, to: from + 1 }),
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
        done: done(us[pi].range),
      });
    }
  }
  return lanes;
}

// 歌声の段: 発声区間、立ち上がり、強制アラインメントで求めた単語の位置
function vocalLanes(lyrics: Lyrics, vocal: CheckResult): Lane[] {
  const base = { sung: true };
  return [
    {
      id: "segments",
      label: "発声区間",
      color: "#d0ebff",
      blocks: vocal.segments.map(([startMs, endMs], i) => ({ ...base, key: `${i}`, text: "", startMs, endMs })),
    },
    {
      id: "onsets",
      label: "立ち上がり",
      color: "#ffd43b",
      blocks: vocal.onsets.map(([ms]) => ({ ...base, key: `${ms}`, text: "", startMs: ms, endMs: ms, mark: true })),
    },
    {
      id: "forced",
      label: "強制アラインメント",
      color: "#cc5de8",
      blocks: Object.entries(vocal.forced).map(([key, ms]) => {
        const [pi, wi] = key.split("-").map(Number);
        return { ...base, key, text: lyrics.phrases[pi]?.words[wi]?.chars.join("") ?? "", startMs: ms, endMs: ms, mark: true };
      }),
    },
  ];
}

export type VoiceView = { vocal: CheckResult; correction: Correction };

export function sourceGroups(project: Project, voice: VoiceView | null): LaneGroup[] {
  const { lyrics, timings, alignment, taps } = project;
  if (!lyrics) return [];
  const groups: LaneGroup[] = [];
  if (voice) groups.push({ id: "vocal", label: "歌声", lanes: vocalLanes(lyrics, voice.vocal) });
  const tapCount = Object.keys(taps ?? {}).length;
  if (taps && tapCount) {
    groups.push({ id: "taps", label: `見本タップ（打った値 ${tapCount}）`, lanes: tapLanes(lyrics, taps) });
  }
  if (voice) {
    const low = new Set(voice.correction.review.map((r) => r.key));
    // 補正後のタップから作る確定値と同じ値がすでに確定値にある範囲は、反映済みとして薄く出す
    const created = timings ? timingsFromTaps(lyrics, voice.correction.taps).timings : null;
    const done = (range: CharRange) => !!timings && !!created && sameRange(timings.confirmed, created, range);
    groups.push({
      id: "corrected",
      label: `見本タップ（補正後。赤は要確認 ${low.size}、薄いのは確定値に反映済み）`,
      lanes: tapLanes(lyrics, voice.correction.taps, { colors: CORRECTED_COLORS, low, done }),
    });
  }
  if (timings?.original) {
    // 原本は TextAlive の時刻なので、確定値と見比べられるよう、整列をかけたローカル時刻で出す
    const local = timings.original.map(([s, e]): Timing => [applyAlignment(alignment, s), applyAlignment(alignment, e)]);
    groups.push({ id: "textalive", label: "TextAlive（原本）", lanes: timingLanes(lyrics, local, TEXTALIVE_COLORS) });
  }
  return groups;
}
