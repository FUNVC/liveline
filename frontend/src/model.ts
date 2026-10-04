// 時刻はすべてミリ秒の整数。歌詞は「フレーズ ⊃ 単語 ⊃ 文字」で、タイミングは文字にだけ持たせる。
// 単語・フレーズの範囲は子（最初の文字の開始〜最後の文字の終了）から計算する。

export type Timing = [startMs: number, endMs: number];

export type Lyrics = {
  phrases: {
    // 歌でない行（クレジットなど）は AI 補正と書き出しの対象から外す
    sung: boolean;
    // 空行のあとの行（と最初の行）。サビやBメロの頭など、前に間奏があることが多く、時刻がずれやすい
    blockStart?: boolean;
    // reading（ひらがな）は、自動で付く読みを上書きする。Whisper との対応づけに使う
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

// 文字単位のタイミングは、句読点・空白・括弧も含めて TextAlive の値のまま取り込む
export function normalize(entry: TextAliveEntry): Imported {
  if (!entry.lyrics?.phrases?.length) {
    throw new Error("TextAlive の JSON ではありません（lyrics.phrases がありません）");
  }
  const original: Timing[] = [];
  const phrases = entry.lyrics.phrases.map((p) => ({
    sung: true,
    words: p.words.map((w) => ({
      chars: w.characters.map((c) => {
        if (!Number.isInteger(c.startTime) || !Number.isInteger(c.endTime)) {
          throw new Error(`文字「${c.char}」の時刻が整数ではありません`);
        }
        original.push([c.startTime, c.endTime]);
        return c.char;
      }),
    })),
  }));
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
        key: `${pi}-${wi}`,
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

export type TapTarget = {
  key: string;
  phrase: number;
  text: string;
  // 文字ごとに打つとき、その文字がある単語と、単語の中の文字番号
  word?: string;
  charIndex?: number;
  end?: boolean;
};

const NOT_SYLLABLE = "ゃゅょぁぃぅぇぉゎャュョァィゥェォヮっッー";
const HAS_LETTER = /[\p{L}\p{N}]/u;

// 音節の頭になる文字。小さいかな・促音・長音・記号は、前の文字の中に入るので対象にしない
export const startsSyllable = (c: string) => HAS_LETTER.test(c) && !NOT_SYLLABLE.includes(c);

// 見本タップで打つ対象。歌でない行と、記号だけの単語（読みがなく対応づけに使われない）は除く。
// 単語のキーは "フレーズ番号-単語番号"。
// chars: 単語を、音節の頭になる文字ごとの対象にする。最初の文字のキーは単語と同じ、2 つ目からは "単語のキー-単語内の文字番号"。
//   英数字の単語は、文字ごとには打たない
// ends: 各フレーズの最後に「フレーズの終わり」（キーは "フレーズ番号-end"）を入れる
export function tapTargets(lyrics: Lyrics, { chars = false, ends = false } = {}): TapTarget[] {
  return lyrics.phrases.flatMap((p, pi) => {
    if (!p.sung) return [];
    const words = p.words.flatMap((w, wi): TapTarget[] => {
      const word = w.chars.join("");
      if (!HAS_LETTER.test(word)) return [];
      const key = `${pi}-${wi}`;
      if (!chars) return [{ key, phrase: pi, text: word }];
      if (/^[\x20-\x7e]+$/.test(word)) return [{ key, phrase: pi, text: word, word, charIndex: 0 }];
      const first = w.chars.findIndex(startsSyllable);
      return w.chars.flatMap((c, ci): TapTarget[] =>
        ci === first
          ? [{ key, phrase: pi, text: c, word, charIndex: ci }]
          : ci > first && startsSyllable(c)
            ? [{ key: `${key}-${ci}`, phrase: pi, text: c, word, charIndex: ci }]
            : [],
      );
    });
    return ends && words.length ? [...words, { key: `${pi}-end`, phrase: pi, text: "（フレーズの終わり）", end: true }] : words;
  });
}

// ブロックの頭（blockStart の行の、打つ対象の最初の単語）のキー
export function blockHeads(lyrics: Lyrics): Set<string> {
  const heads = new Set<string>();
  const seen = new Set<number>();
  for (const t of tapTargets(lyrics)) {
    if (seen.has(t.phrase)) continue;
    seen.add(t.phrase);
    if (lyrics.phrases[t.phrase].blockStart) heads.add(t.key);
  }
  return heads;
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
