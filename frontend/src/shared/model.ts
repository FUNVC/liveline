// 時刻はすべてミリ秒の整数。歌詞は「フレーズ ⊃ 単語 ⊃ 文字」で、タイミングは文字にだけ持たせる。
// 単語・フレーズの範囲は子（最初の文字の開始〜最後の文字の終了）から計算する。

export type Timing = [startMs: number, endMs: number];

export type Lyrics = {
  phrases: {
    // 歌でない行（クレジットなど）は、見本タップと書き出しの対象から外す
    sung: boolean;
    // 空行のあとの行（と最初の行）
    blockStart?: boolean;
    // reading（ひらがな）は、自動で付く読みを上書きする。強制アラインメントに使う
    words: { chars: string[]; reading?: string }[];
  }[];
};

// TextAlive 時刻 t を、ローカル音源の時刻 t × scale + offsetMs に写す
export type Alignment = { offsetMs: number; scale: number };

// TextAlive 時刻のまま保存する。隣り合う区間が重なることがある
export type ChorusSection = { startMs: number; endMs: number };

// exportJsonDataEntry() の出力のうち、取り込みで読む部分
export type TextAliveEntry = {
  analysis?: { segments?: { chorus: boolean; startTime: number; endTime: number }[] };
  lyrics?: {
    phrases: {
      words: { characters: { char: string; startTime: number; endTime: number }[] }[];
    }[];
  };
};

export const IDENTITY: Alignment = { offsetMs: 0, scale: 1 };

export type Imported = {
  lyrics: Lyrics;
  original: Timing[];
  chorusSections: ChorusSection[];
};

// 文字単位のタイミングは、句読点・空白・括弧も含めて TextAlive の値のまま取り込む。
// 文字のない単語と単語のないフレーズは除く（範囲を子から計算できず、画面が描けなくなる）。文字の順とタイミングの対応は変わらない
export function normalize(entry: TextAliveEntry): Imported {
  if (!entry.lyrics?.phrases?.length) {
    throw new Error("TextAlive の JSON ではありません（lyrics.phrases がありません）");
  }
  const original: Timing[] = [];
  const phrases = entry.lyrics.phrases
    .map((p) => ({
      sung: true,
      words: p.words
        .filter((w) => w.characters.length > 0)
        .map((w) => ({
          chars: w.characters.map((c) => {
            if (!Number.isInteger(c.startTime) || !Number.isInteger(c.endTime)) {
              throw new Error(`文字「${c.char}」の時刻が整数ではありません`);
            }
            original.push([c.startTime, c.endTime]);
            return c.char;
          }),
        })),
    }))
    .filter((p) => p.words.length > 0);
  if (!phrases.length) throw new Error("歌詞に文字がありません");
  const chorusSections = (entry.analysis?.segments ?? [])
    .filter((s) => s.chorus)
    .map((s) => ({ startMs: s.startTime, endMs: s.endTime }));
  return { lyrics: { phrases }, original, chorusSections };
}

export type WordSpan = {
  key: string; // "フレーズ番号-単語番号"
  phrase: number;
  text: string;
  startMs: number;
  endMs: number;
};

export type PhraseSpan = {
  text: string;
  startMs: number;
  endMs: number;
  words: WordSpan[];
};

export function spans(lyrics: Lyrics, timings: Timing[]): PhraseSpan[] {
  let index = 0;
  return lyrics.phrases.map((p, pi) => {
    const words = p.words.map((w, wi) => {
      const first = timings[index];
      const last = timings[index + w.chars.length - 1];
      index += w.chars.length;
      return {
        key: wordKey(pi, wi),
        phrase: pi,
        text: w.chars.join(""),
        startMs: first[0],
        endMs: last[1],
      };
    });
    return {
      text: words.map((w) => w.text).join(""),
      startMs: words[0].startMs,
      endMs: words[words.length - 1].endMs,
      words,
    };
  });
}

// 見本タップで打つ対象。key は taps に保存するときの名前で、対象の種類と位置は kind と番号で持つ（key の文字列は解析しない）
// word: 単語の開始（単語の最初の音節の頭の文字）/ char: 単語の 2 つ目以降の音節の頭の文字
export type StartTarget = {
  kind: "word" | "char";
  key: string;
  phrase: number;
  wordIndex: number;
  // 単語の中の文字番号。単語ごとに打つときは 0
  charIndex: number;
  text: string;
  // その文字がある単語
  word: string;
};

export type EndTarget = { kind: "end"; key: string; phrase: number; text: string };

export type TapTarget = StartTarget | EndTarget;

// 単語の開始を打った値のキー
export const wordKey = (phrase: number, wordIndex: number) => `${phrase}-${wordIndex}`;

const NOT_SYLLABLE = "ゃゅょぁぃぅぇぉゎャュョァィゥェォヮっッー";
export const HAS_LETTER = /[\p{L}\p{N}]/u;

// 音節の頭になる文字。小さいかな・促音・長音・記号は、前の文字の中に入るので対象にしない
export const startsSyllable = (c: string) => HAS_LETTER.test(c) && !NOT_SYLLABLE.includes(c);

// 見本タップで打つ対象。歌でない行と、記号だけの単語（読みがなく強制アラインメントに使われない）は除く。
// 単語のキーは "フレーズ番号-単語番号"。
// chars: 単語を、音節の頭になる文字ごとの対象にする。最初の文字のキーは単語と同じ、2 つ目からは "単語のキー-単語内の文字番号"。
//   英数字の単語は、文字ごとには打たない
// ends: 各フレーズの最後に「フレーズの終わり」（キーは "フレーズ番号-end"）を入れる
export function tapTargets(lyrics: Lyrics, options?: { chars?: boolean }): StartTarget[];
export function tapTargets(lyrics: Lyrics, options: { chars?: boolean; ends: boolean }): TapTarget[];
export function tapTargets(lyrics: Lyrics, { chars = false, ends = false } = {}): TapTarget[] {
  return lyrics.phrases.flatMap((p, pi) => {
    if (!p.sung) return [];
    const words = p.words.flatMap((w, wi): StartTarget[] => {
      const word = w.chars.join("");
      if (!HAS_LETTER.test(word)) return [];
      const key = wordKey(pi, wi);
      const start = { kind: "word", key, phrase: pi, wordIndex: wi, text: word, word, charIndex: 0 } as const;
      if (!chars) return [start];
      // 単語は末尾に空白を含むので、全角スペースで判定に落ちないよう trim する
      if (/^[\x20-\x7e]+$/.test(word.trim())) return [start];
      const first = w.chars.findIndex(startsSyllable);
      return w.chars.flatMap((c, ci): StartTarget[] =>
        ci === first
          ? [{ ...start, text: c, charIndex: ci }]
          : ci > first && startsSyllable(c)
            ? [{ ...start, kind: "char", key: `${key}-${ci}`, text: c, charIndex: ci }]
            : [],
      );
    });
    return ends && words.length ? [...words, { kind: "end", key: `${pi}-end`, phrase: pi, text: "（フレーズの終わり）" } as const] : words;
  });
}

export function applyAlignment(a: Alignment, ms: number): number {
  return Math.round(ms * a.scale + a.offsetMs);
}

// 画面（ローカル時刻）で付けたサビ区間を、保存する TextAlive 時刻に戻して足す
export function addChorus(sections: ChorusSection[], a: Alignment, startMs: number, endMs: number): ChorusSection[] {
  const back = (ms: number) => Math.round((ms - a.offsetMs) / a.scale);
  return [...sections, { startMs: back(startMs), endMs: back(endMs) }];
}

// ローカル時刻 ms を含む、画面上のひとまとまりのサビ（重なった区間を 1 つにしたもの）を消す
export function removeChorusAt(sections: ChorusSection[], a: Alignment, ms: number): ChorusSection[] {
  const local = sections.map((s) => ({ s, startMs: applyAlignment(a, s.startMs), endMs: applyAlignment(a, s.endMs) }));
  const block = mergeChorus(local).find((c) => ms >= c.startMs && ms < c.endMs);
  if (!block) return sections;
  return local.filter((l) => !(l.startMs < block.endMs && l.endMs > block.startMs)).map((l) => l.s);
}

// 整列を from から to に変えたとき、手で直した値も含めて同じだけ動かす
export function retarget(timings: Timing[], from: Alignment, to: Alignment): Timing[] {
  const move = (ms: number) => Math.round(((ms - from.offsetMs) / from.scale) * to.scale + to.offsetMs);
  return timings.map(([s, e]) => [move(s), move(e)]);
}

// TextAlive の曲ページ URL（textalive.jp/songs/...）も、piapro の URL もそのまま受け付ける
export function songUrlFrom(input: string): string {
  const text = input.trim();
  const m = text.match(/^https?:\/\/textalive\.jp\/songs\/([^/?#]+)/);
  if (m) {
    const decoded = decodeURIComponent(m[1]);
    return /^https?:\/\//.test(decoded) ? decoded : `https://${decoded}`;
  }
  if (/^https?:\/\//.test(text)) return text;
  throw new Error("曲の URL を入力してください");
}

// 楽曲のサビ区間を、ローカル音源の時刻に直して、重なりを 1 つにまとめたもの。表示・歌詞の判定・映像のすべてで使う
export function chorusOf(project: { chorusSections?: ChorusSection[]; alignment: Alignment }): ChorusSection[] {
  return mergeChorus(project.chorusSections ?? []).map((c) => ({
    startMs: applyAlignment(project.alignment, c.startMs),
    endMs: applyAlignment(project.alignment, c.endMs),
  }));
}

// ローカル時刻 ms がサビの中か。chorus は chorusOf の値。フレーズは開始の時刻で判定する
export const inChorus = (chorus: ChorusSection[], ms: number) => chorus.some((c) => ms >= c.startMs && ms < c.endMs);

// 表示用に、重なったり接したりしているサビ区間を 1 つにまとめる
export function mergeChorus(sections: ChorusSection[]): ChorusSection[] {
  const sorted = [...sections].sort((a, b) => a.startMs - b.startMs);
  const merged: ChorusSection[] = [];
  for (const s of sorted) {
    const last = merged[merged.length - 1];
    if (last && s.startMs <= last.endMs) last.endMs = Math.max(last.endMs, s.endMs);
    else merged.push({ ...s });
  }
  return merged;
}
