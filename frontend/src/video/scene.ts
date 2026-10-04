// 映像に出す歌詞の時間と配置の計算。描画ライブラリに依存させず、時刻だけで決まるようにする
// （書き出しでは時刻を固定してフレームを順に描くので、同じ時刻なら必ず同じ絵になる必要がある）
import { applyAlignment, mergeChorus, type Alignment, type ChorusSection, type Lyrics, type Timing } from "../shared/model";

// 英単語が出きるまでの最長時間。語尾を伸ばして歌っても、文字の登場まで遅くしない
const MAX_LATIN_WORD_MS = 500;

export type ScenePhrase = {
  chars: string[];
  // 単語の終わりの文字番号（その文字の次）。行の折り返しを単語の切れ目で行うため
  wordEnds: number[];
  times: Timing[];
  startMs: number;
  endMs: number;
  chorus: boolean;
};

export type Scene = {
  phrases: ScenePhrase[];
  // ローカル音源の時刻に直したサビ区間（連続する区間はまとめてある）
  chorus: ChorusSection[];
};

// 歌でない行と、空の行は映像に出さない。サビは TextAlive の時刻なので、ローカル音源の時刻に直して判定する
export function buildScene(
  lyrics: Lyrics,
  timings: Timing[],
  chorusSections: ChorusSection[],
  alignment: Alignment,
): Scene {
  const chorus = mergeChorus(chorusSections).map((c) => ({
    startMs: applyAlignment(alignment, c.startMs),
    endMs: applyAlignment(alignment, c.endMs),
  }));
  const phrases: ScenePhrase[] = [];
  let index = 0;
  for (const p of lyrics.phrases) {
    const chars: string[] = [];
    const wordEnds: number[] = [];
    for (const w of p.words) {
      chars.push(...w.chars);
      wordEnds.push(chars.length);
    }
    const sungTimes = timings.slice(index, index + chars.length);
    index += chars.length;
    if (!p.sung || chars.join("").trim() === "") continue;
    const startMs = sungTimes[0][0];
    phrases.push({
      chars,
      wordEnds,
      times: capLatinWords(p.words, sungTimes),
      startMs,
      endMs: sungTimes[sungTimes.length - 1][1],
      chorus: chorus.some((c) => startMs >= c.startMs && startMs < c.endMs),
    });
  }
  return { phrases, chorus };
}

// 英単語の文字の時刻を、単語の頭から MAX_LATIN_WORD_MS 以内に収める。長さが超えるときだけ、頭を基準に縮める
function capLatinWords(words: Lyrics["phrases"][number]["words"], times: Timing[]): Timing[] {
  const result = times.slice();
  let i = 0;
  for (const w of words) {
    const to = i + w.chars.length;
    if (/^[\x20-\x7e]+$/.test(w.chars.join("")) && to > i) {
      const start = times[i][0];
      const span = times[to - 1][1] - start;
      if (span > MAX_LATIN_WORD_MS) {
        const k = MAX_LATIN_WORD_MS / span;
        for (let j = i; j < to; j++) result[j] = [start + (times[j][0] - start) * k, start + (times[j][1] - start) * k];
      }
    }
    i = to;
  }
  return result;
}

export type Line = { from: number; to: number; width: number };

// 文字幅から、単語の切れ目で折り返した行を作る。1 語が maxWidth を超えるときは文字の途中で折り返す
export function breakLines(widths: number[], wordEnds: number[], maxWidth: number): Line[] {
  const lines: Line[] = [];
  let from = 0;
  let width = 0;
  let wordStart = 0;
  const flush = (to: number) => {
    lines.push({ from, to, width });
    from = to;
    width = 0;
  };
  for (const end of wordEnds) {
    const wordWidth = widths.slice(wordStart, end).reduce((a, b) => a + b, 0);
    if (width > 0 && width + wordWidth > maxWidth) flush(wordStart);
    if (wordWidth > maxWidth) {
      for (let i = wordStart; i < end; i++) {
        if (width > 0 && width + widths[i] > maxWidth) flush(i);
        width += widths[i];
      }
    } else {
      width += wordWidth;
    }
    wordStart = end;
  }
  if (from < widths.length) flush(widths.length);
  return lines;
}

// 行の左端から、いま歌っている位置までの距離。歌い終えた文字は幅いっぱい、歌っている文字は途中まで
export function wipeX(line: Line, widths: number[], times: Timing[], tMs: number): number {
  let x = 0;
  for (let i = line.from; i < line.to; i++) {
    const [start, end] = times[i];
    if (tMs >= end) x += widths[i];
    else if (tMs > start) return x + (widths[i] * (tMs - start)) / (end - start);
    else break;
  }
  return x;
}

export type Life = {
  visible: boolean;
  // 登場の進み具合（0〜1）と、退場の進み具合（0〜1）
  inProgress: number;
  outProgress: number;
};

// 歌い始めの leadMs 前に登場し、歌い終わりから holdMs かけて退場する
export function phraseLife(tMs: number, startMs: number, endMs: number, leadMs: number, holdMs: number): Life {
  if (tMs < startMs - leadMs || tMs > endMs + holdMs) return { visible: false, inProgress: 0, outProgress: 0 };
  return {
    visible: true,
    inProgress: Math.min(Math.max((tMs - (startMs - leadMs)) / leadMs, 0), 1),
    outProgress: tMs > endMs ? Math.min((tMs - endMs) / holdMs, 1) : 0,
  };
}

// サビの背景へ切り替える度合い。区間の前後 rampMs で滑らかに変える
export function chorusIntensity(tMs: number, chorus: ChorusSection[], rampMs: number): number {
  let best = 0;
  for (const c of chorus) {
    best = Math.max(best, Math.min((tMs - (c.startMs - rampMs)) / rampMs, (c.endMs + rampMs - tMs) / rampMs, 1));
  }
  return Math.max(best, 0);
}
