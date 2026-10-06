import type { Lyrics } from "../shared/model";

type Word = Lyrics["phrases"][number]["words"][number];

export const SEPARATOR = "|";

export function fromPhrases(phrases: { words: string[]; blockStart: boolean }[]): Lyrics {
  return {
    phrases: phrases.map(({ words, blockStart }) => ({
      sung: true,
      blockStart,
      words: words.map((w) => ({ chars: [...w] })),
    })),
  };
}

export const marked = (words: Word[]): string => words.map((w) => w.chars.join("")).join(SEPARATOR);

// 区切り記号の入力から単語を組み直す。本文が変わる編集は受け付けない（null）。
// 位置と文字が変わらなかった単語は、読みの上書きを引き継ぐ
export function reflow(words: Word[], input: string): Word[] | null {
  const text = words.map((w) => w.chars.join("")).join("");
  if (input.split(SEPARATOR).join("") !== text) return null;

  const oldByOffset = new Map<number, Word>();
  let offset = 0;
  for (const w of words) {
    oldByOffset.set(offset, w);
    offset += w.chars.length;
  }

  const result: Word[] = [];
  offset = 0;
  for (const part of input.split(SEPARATOR)) {
    if (part === "") continue;
    const chars = [...part];
    const old = oldByOffset.get(offset);
    const same = old && old.chars.join("") === part;
    result.push(same && old.reading ? { chars, reading: old.reading } : { chars });
    offset += chars.length;
  }
  return result;
}

// フレーズ pi を、単語 wi の手前で 2 つに分ける。文字の順は変わらないので、タイミングはそのまま使える。
// 番号が変わるので、打ったタイミング（taps）のキーも付け替える
export function splitPhrase(
  lyrics: Lyrics,
  taps: Record<string, number>,
  pi: number,
  wi: number,
): { lyrics: Lyrics; taps: Record<string, number> } {
  const phrase = lyrics.phrases[pi];
  const phrases = [
    ...lyrics.phrases.slice(0, pi),
    { ...phrase, words: phrase.words.slice(0, wi) },
    { ...phrase, blockStart: false, words: phrase.words.slice(wi) },
    ...lyrics.phrases.slice(pi + 1),
  ];
  const moved = Object.entries(taps).map(([key, ms]): [string, number] => {
    const [p, w, ...rest] = key.split("-");
    const phraseIndex = Number(p);
    if (phraseIndex < pi) return [key, ms];
    if (phraseIndex > pi) return [[phraseIndex + 1, w, ...rest].join("-"), ms];
    // 分ける前のフレーズの終わりは、後ろ側のフレーズの終わりになる
    if (w === "end") return [`${pi + 1}-end`, ms];
    return Number(w) < wi ? [key, ms] : [[pi + 1, Number(w) - wi, ...rest].join("-"), ms];
  });
  return { lyrics: { phrases }, taps: Object.fromEntries(moved) };
}

// フレーズ pi と次のフレーズを 1 つにする。頭と歌かどうかは前側を引き継ぐ。splitPhrase の逆
export function mergePhrase(
  lyrics: Lyrics,
  taps: Record<string, number>,
  pi: number,
): { lyrics: Lyrics; taps: Record<string, number> } {
  const [a, b] = [lyrics.phrases[pi], lyrics.phrases[pi + 1]];
  const phrases = [
    ...lyrics.phrases.slice(0, pi),
    { ...a, words: [...a.words, ...b.words] },
    ...lyrics.phrases.slice(pi + 2),
  ];
  const moved = Object.entries(taps).flatMap(([key, ms]): [string, number][] => {
    const [p, w, ...rest] = key.split("-");
    const phraseIndex = Number(p);
    if (phraseIndex < pi) return [[key, ms]];
    if (phraseIndex > pi + 1) return [[[phraseIndex - 1, w, ...rest].join("-"), ms]];
    if (phraseIndex === pi) return w === "end" ? [] : [[key, ms]];
    return [[w === "end" ? `${pi}-end` : [pi, Number(w) + a.words.length, ...rest].join("-"), ms]];
  });
  return { lyrics: { phrases }, taps: Object.fromEntries(moved) };
}
