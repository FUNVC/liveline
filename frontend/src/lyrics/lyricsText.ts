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
