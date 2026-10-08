import type { Lyrics, Timing } from "../shared/model";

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

type Timings = { original?: Timing[]; confirmed: Timing[] };

// フレーズ pi のテキストボックスの入力を反映する。「|」の増減は単語の区切りの変更、文字を消す編集はその文字の削除になる。
// 文字を足す・書き換える編集は、足した文字のタイミングが決まらないので受け付けない（null）。
// 単語の番号が変わるので、このフレーズの打ったタイミング（taps）は捨てる。全部消すとフレーズごと消え、後ろの番号を詰める
export function editPhrase(
  lyrics: Lyrics,
  timings: Timings | undefined,
  taps: Record<string, number>,
  pi: number,
  input: string,
): { lyrics: Lyrics; timings: Timings | undefined; taps: Record<string, number> } | null {
  const phrase = lyrics.phrases[pi];
  const old = phrase.words.flatMap((w) => w.chars);
  const next = [...input.split(SEPARATOR).join("")];

  // 一度の編集は 1 か所なので、前後の共通部分を除いた真ん中が、消えた文字になる。
  // 後ろの共通部分は old 側でも head より手前に食い込ませない。同じ行を貼り付けたときなどに、前後が重なって文字が増えたまま通ってしまう
  let head = 0;
  while (head < next.length && next[head] === old[head]) head++;
  let tail = 0;
  while (
    tail < next.length - head &&
    tail < old.length - head &&
    next[next.length - 1 - tail] === old[old.length - 1 - tail]
  )
    tail++;
  if (head + tail !== next.length) return null;
  const deleted = { from: head, to: old.length - tail };

  let offset = 0;
  const kept: Word[] = [];
  for (const w of phrase.words) {
    const chars = w.chars.filter((_, i) => {
      const at = offset + i;
      return at < deleted.from || at >= deleted.to;
    });
    offset += w.chars.length;
    if (chars.length === w.chars.length) kept.push(w);
    // 文字が減った単語の読みは合わなくなる
    else if (chars.length > 0) kept.push({ chars });
  }

  const removed = kept.length === 0;
  const words = removed ? [] : reflow(kept, input)!;
  const phrases = removed
    ? lyrics.phrases.filter((_, i) => i !== pi)
    : lyrics.phrases.map((p, i) => (i === pi ? { ...p, words } : p));

  const moved = Object.entries(taps).flatMap(([key, ms]): [string, number][] => {
    const [p, ...rest] = key.split("-");
    const phraseIndex = Number(p);
    if (phraseIndex < pi) return [[key, ms]];
    if (phraseIndex === pi) return [];
    return [[removed ? [phraseIndex - 1, ...rest].join("-") : key, ms]];
  });

  const charStart = lyrics.phrases.slice(0, pi).reduce((sum, p) => sum + p.words.reduce((n, w) => n + w.chars.length, 0), 0);
  const cut = (ts: Timing[]) => [...ts.slice(0, charStart + deleted.from), ...ts.slice(charStart + deleted.to)];
  return {
    lyrics: { phrases },
    timings: timings && {
      ...timings,
      ...(timings.original && { original: cut(timings.original) }),
      confirmed: cut(timings.confirmed),
    },
    taps: Object.fromEntries(moved),
  };
}
