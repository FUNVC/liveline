// 映像に出す歌詞の時間と配置の計算。描画ライブラリに依存させず、時刻だけで決まるようにする
// （書き出しでは時刻を固定してフレームを順に描くので、同じ時刻なら必ず同じ絵になる必要がある）
import type { Project } from "../shared/api";
import { chorusOf, inChorus, type ChorusSection, type Lyrics, type Timing } from "../shared/model";
import { hash01 } from "./motion";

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

// 楽曲の映像に出す歌詞。プレビュー・書き出し・書き出し後に変わったかの比較（sceneHash）で同じものを使うため、ここだけで作る。
// 確定値がなければ null
export function sceneOf(project: Pick<Project, "lyrics" | "timings" | "chorusSections" | "alignment">): Scene | null {
  return project.lyrics && project.timings ? buildScene(project.lyrics, project.timings.confirmed, chorusOf(project)) : null;
}

// 歌でない行と、空の行は映像に出さない
function buildScene(lyrics: Lyrics, timings: Timing[], chorus: ChorusSection[]): Scene {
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
      chorus: inChorus(chorus, startMs),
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

// 行の高さ（横書き）と列の幅（縦書き）の、フォントサイズに対する倍率
export const LINE_HEIGHT = 1.35;

const sumRange = (values: number[], from: number, to: number) => values.slice(from, to).reduce((a, b) => a + b, 0);

// 行を左右の画面に振り分ける。画面が 1 つなら全部 0 番。
// 2 行以上なら前半を左、後半を右に置く。1 行だけなら、中央の境目をまたがないよう、左右の幅が釣り合う位置で 2 つに割る
// （単語が 1 つしかなければ文字の途中で割る）。1 文字だけのときは割れないので左に置く
export function assignScreens(
  lines: Line[],
  advances: number[],
  wordEnds: number[],
  screens: number,
): { line: Line; screen: number }[] {
  if (screens === 1) return lines.map((line) => ({ line, screen: 0 }));
  if (lines.length >= 2) {
    const left = Math.ceil(lines.length / 2);
    return lines.map((line, i) => ({ line, screen: i < left ? 0 : 1 }));
  }
  const [only] = lines;
  const cuts = wordEnds.length > 1 ? wordEnds.slice(0, -1) : Array.from({ length: only.to - only.from - 1 }, (_, i) => only.from + i + 1);
  if (cuts.length === 0) return [{ line: only, screen: 0 }];
  const imbalance = (cut: number) => Math.max(sumRange(advances, only.from, cut), sumRange(advances, cut, only.to));
  const cut = cuts.reduce((best, c) => (imbalance(c) < imbalance(best) ? c : best));
  return [
    { line: { from: only.from, to: cut, width: sumRange(advances, only.from, cut) }, screen: 0 },
    { line: { from: cut, to: only.to, width: sumRange(advances, cut, only.to) }, screen: 1 },
  ];
}

// フォントサイズ 1 のときの文字の幅（横書き）と送り（縦書き）
export type PhraseMetrics = { widths: number[]; heights: number[]; wordEnds: number[] };

// フレーズが範囲（area は 1 画面ぶん）に収まる最大のフォントサイズ。横書きは行の幅と行数 × 行の高さ、
// 縦書きは列の長さと列数 × 列の幅で決まる。画面が複数あるときは、行（列）を画面に振り分けた段数で数える
export function fitFontSize(layout: "horizontal" | "vertical", phrase: PhraseMetrics, area: Box, screens: number): number {
  const vertical = layout === "vertical";
  const advances = vertical ? phrase.heights : phrase.widths;
  const along = vertical ? area.h : area.w;
  const across = vertical ? area.w : area.h;
  const fits = (size: number) => {
    const lines = breakLines(advances.map((a) => a * size), phrase.wordEnds, along);
    return Math.ceil(lines.length / screens) * LINE_HEIGHT * size <= across;
  };
  let lo = 0;
  let hi = across / LINE_HEIGHT;
  if (fits(hi)) return hi;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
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

// 縦書きで横に寝かせる文字（長音・ダッシュ・括弧・英数字）と、右上に寄せる文字（句読点・小書きの仮名）
const ROTATE_IN_VERTICAL = /^[ー－―—〜～…‥（）()「」『』【】［］[\]<>＜＞=＝\-:：;；!?A-Za-z0-9 ]$/;
const UPPER_RIGHT = /^[、。，．,.]$/;
const SMALL_KANA = /^[ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ]$/;

// 縦書きでの文字の置き方。dx・dy は文字の大きさに対する割合で、右と下が正
export function verticalForm(ch: string): { rotate: boolean; dx: number; dy: number } {
  if (UPPER_RIGHT.test(ch)) return { rotate: false, dx: 0.32, dy: -0.32 };
  if (SMALL_KANA.test(ch)) return { rotate: false, dx: 0.1, dy: -0.1 };
  return { rotate: ROTATE_IN_VERTICAL.test(ch), dx: 0, dy: 0 };
}

export type Box = { w: number; h: number };
// x・y は配置する範囲の中心からの、単語の中心の位置
export type Spot = { x: number; y: number; scale: number; vertical: boolean };

// 縦向きにする単語の割合と、単語の大きさの幅
const SCATTER_VERTICAL_RATE = 0.3;
const SCATTER_MIN_SCALE = 0.75;
const SCATTER_SCALE_RANGE = 0.9;
// 単語に掛かる倍率の最大
export const SCATTER_MAX_SCALE = SCATTER_MIN_SCALE + SCATTER_SCALE_RANGE;
// 1 つの大きさで置き場所を探す回数と、見つからないときに縮める回数
const SCATTER_TRIES = 40;
const SCATTER_SHRINKS = 3;

const overlaps = (a: Box & { x: number; y: number }, b: Box & { x: number; y: number }) => {
  const gap = 0.15 * Math.min(a.w, a.h, b.w, b.h);
  return Math.abs(a.x - b.x) * 2 < a.w + b.w + gap * 2 && Math.abs(a.y - b.y) * 2 < a.h + b.h + gap * 2;
};

// 散らばり配置。単語ごとに大きさと向きを決め、範囲（area）からはみ出さず、ほかの単語と重ならない場所に置く。
// 単語は横書き・縦書きそれぞれの大きさ（倍率 1 のとき）と、空白以外の文字数を渡す。空白だけの単語（chars が 0）は置かない。
// 置き場所が見つからないときは縮めて探し直し、それでもだめなら重なりを許す
export function scatterLayout(words: { horizontal: Box; vertical: Box; chars: number }[], area: Box, seed: number): Spot[] {
  const placed: (Box & { x: number; y: number })[] = [];
  return words.map((word, k) => {
    if (word.chars === 0) return { x: 0, y: 0, scale: 1, vertical: false };
    const vertical = word.chars >= 2 && hash01(seed + k, 1) < SCATTER_VERTICAL_RATE;
    const box = vertical ? word.vertical : word.horizontal;
    let scale = Math.min(SCATTER_MIN_SCALE + SCATTER_SCALE_RANGE * hash01(seed + k, 2), area.w / box.w, area.h / box.h);
    for (let shrink = 0; ; shrink++) {
      const w = box.w * scale;
      const h = box.h * scale;
      for (let n = 0; n < SCATTER_TRIES; n++) {
        const rect = {
          x: (hash01(seed + k, shrink * 100 + n * 2 + 3) - 0.5) * (area.w - w),
          y: (hash01(seed + k, shrink * 100 + n * 2 + 4) - 0.5) * (area.h - h),
          w,
          h,
        };
        if (shrink >= SCATTER_SHRINKS || !placed.some((p) => overlaps(p, rect))) {
          placed.push(rect);
          return { x: rect.x, y: rect.y, scale, vertical };
        }
      }
      scale *= 0.8;
    }
  });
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
