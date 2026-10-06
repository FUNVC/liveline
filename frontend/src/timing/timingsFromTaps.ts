import { units } from "./edit";
import { HAS_LETTER, tapTargets, type Lyrics, type Timing } from "../shared/model";

// 打っていない文字の間を分けるときの重み。小さいかなは前の音に含まれるので軽くし、記号と空白は長さを持たせない
const SMALL_KANA = "ゃゅょぁぃぅぇぉゎャュョァィゥェォヮ";
const weight = (c: string) => (!HAS_LETTER.test(c) ? 0 : SMALL_KANA.includes(c) ? 0.3 : 1);

// 文字番号 index の文字が ms に始まる、という点（フレーズの終わりは、最後の文字の次の番号）
type Point = { index: number; ms: number };

// 打った点を、文字番号の順に並べる。打った時刻が逆転していても、開始が戻らないようにする
function tapPoints(lyrics: Lyrics, taps: Record<string, number>): Point[] {
  const us = units(lyrics);
  const targets = tapTargets(lyrics, { chars: true });
  const points: Point[] = [];
  lyrics.phrases.forEach((_, pi) => {
    const own = targets.filter((t) => t.phrase === pi && taps[t.key] !== undefined);
    if (!own.length) return;
    for (const t of own) {
      const wi = Number(t.key.split("-")[1]);
      points.push({ index: us[pi].words[wi].from + (t.charIndex ?? 0), ms: taps[t.key] });
    }
    if (taps[`${pi}-end`] !== undefined) points.push({ index: us[pi].range.to, ms: taps[`${pi}-end`] });
  });
  points.forEach((p, i) => {
    if (i > 0) p.ms = Math.max(p.ms, points[i - 1].ms);
  });
  return points;
}

// 見本タップ（補正後でもよい）から、文字ごとの [開始, 終了] を作る。
// 打った文字の開始は打った時刻。打った点と点の間にある文字（打っていない単語、小さいかな、促音、長音）は、
// 重みに比例して間を分ける。フレーズの最後の単語は、フレーズの終わりのタップで終わる。歌でない行は、直前の終わりに長さ 0 で置く
export function timingsFromTaps(lyrics: Lyrics, taps: Record<string, number>): { timings: Timing[]; untappedWords: number } {
  const us = units(lyrics);
  const chars = lyrics.phrases.flatMap((p) => p.words.flatMap((w) => w.chars));
  const targets = tapTargets(lyrics, { chars: true });
  const points = tapPoints(lyrics, taps);

  // 最初の点より前と最後の点より後の文字は、その点の時刻に長さ 0 で置く
  const timings: Timing[] = chars.map(() => [points[0]?.ms ?? 0, points[0]?.ms ?? 0]);
  points.forEach((a, i) => {
    const b = points[i + 1];
    const end = b?.index ?? chars.length;
    const total = chars.slice(a.index, end).reduce((sum, c) => sum + weight(c), 0);
    let done = 0;
    for (let c = a.index; c < end; c++) {
      if (!b || total === 0) {
        timings[c] = [a.ms, a.ms];
        continue;
      }
      const start = a.ms + ((b.ms - a.ms) * done) / total;
      done += weight(chars[c]);
      timings[c] = [Math.round(start), Math.round(a.ms + ((b.ms - a.ms) * done) / total)];
    }
  });

  lyrics.phrases.forEach((p, pi) => {
    if (p.sung) return;
    for (let c = us[pi].range.from; c < us[pi].range.to; c++) {
      const cursor = c > 0 ? timings[c - 1][1] : 0;
      timings[c] = [cursor, cursor];
    }
  });

  const untappedWords = targets.filter((t) => t.key.split("-").length === 2 && taps[t.key] === undefined).length;
  return { timings, untappedWords };
}

const sameTiming = (a: Timing, b: Timing) => a[0] === b[0] && a[1] === b[1];

/**
 * タップを before から after に変えたときの、確定値。変わったタップの範囲の文字だけを、タップから作った値に入れる。
 * 手で直した文字は、タップの影響を受けない範囲なら残る。
 * TextAlive の歌詞（原本がある）は、最初と最後の打った点の外を確定値のままにする。点の外は打っていないので、確定値の方が正しい。
 * タップが 1 つもなくなったときは、タップだけで作った確定値を捨てる
 */
export function timingsAfterTaps(
  lyrics: Lyrics,
  timings: { original?: Timing[]; confirmed: Timing[] } | undefined,
  before: Record<string, number>,
  after: Record<string, number>,
): { original?: Timing[]; confirmed: Timing[] } | undefined {
  if (Object.keys(after).length === 0) return timings?.original ? timings : undefined;
  const next = timingsFromTaps(lyrics, after).timings;
  if (!timings) return { confirmed: next };
  const prev = timingsFromTaps(lyrics, before).timings;
  const points = tapPoints(lyrics, after);
  const first = points[0].index;
  const last = points[points.length - 1].index;
  const outside = (i: number) => timings.original !== undefined && (i < first || i >= last);
  return { ...timings, confirmed: timings.confirmed.map((t, i) => (outside(i) || sameTiming(prev[i], next[i]) ? t : next[i])) };
}

/**
 * 確定値の位置に合わせた、新しいタップ。打ってある対象だけを、確定値の開始（フレーズの終わりは最後の文字の終了）に揃える。
 * 打っていない対象は増やさない。ドラッグや補正の反映で確定値が動いたときに使う
 */
export function tapsFromTimings(lyrics: Lyrics, taps: Record<string, number>, confirmed: Timing[]): Record<string, number> {
  const us = units(lyrics);
  const next = { ...taps };
  for (const t of tapTargets(lyrics, { chars: true, ends: true })) {
    if (taps[t.key] === undefined) continue;
    if (t.end) {
      next[t.key] = confirmed[us[t.phrase].range.to - 1][1];
    } else {
      const wi = Number(t.key.split("-")[1]);
      next[t.key] = confirmed[us[t.phrase].words[wi].from + (t.charIndex ?? 0)][0];
    }
  }
  return next;
}
