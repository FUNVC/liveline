// 歌詞ファイルの書き出し。時刻はローカル音源の時刻（confirmed）をそのまま使う
import type { Lyrics, TextAliveEntry, Timing } from "../shared/model";
import { spans } from "../shared/model";

const pad = (n: number, width: number) => String(n).padStart(width, "0");

// LRC は 10ms 単位。四捨五入して秒・分へ繰り上げる
export function lrcTime(ms: number): string {
  const cs = Math.round(ms / 10);
  return `${pad(Math.floor(cs / 6000), 2)}:${pad(Math.floor(cs / 100) % 60, 2)}.${pad(cs % 100, 2)}`;
}

export function srtTime(ms: number): string {
  return `${pad(Math.floor(ms / 3600000), 2)}:${pad(Math.floor(ms / 60000) % 60, 2)}:${pad(Math.floor(ms / 1000) % 60, 2)},${pad(ms % 1000, 3)}`;
}

// 歌でない行（クレジットなど）と空の行は出力しない
function sungLines(lyrics: Lyrics, timings: Timing[]) {
  return spans(lyrics, timings)
    .map((p, i) => ({ ...p, text: p.text.trim(), sung: lyrics.phrases[i].sung }))
    .filter((p) => p.sung && p.text !== "");
}

export function toLrc(lyrics: Lyrics, timings: Timing[]): string {
  return sungLines(lyrics, timings).map((p) => `[${lrcTime(p.startMs)}]${p.text}\n`).join("");
}

export function toSrt(lyrics: Lyrics, timings: Timing[]): string {
  return sungLines(lyrics, timings)
    .map((p, i) => `${i + 1}\n${srtTime(p.startMs)} --> ${srtTime(p.endMs)}\n${p.text}\n\n`)
    .join("");
}

// TextAlive の exportJsonDataEntry() と同じ lyrics の形。歌でない行の指定と解析データは入れない
export function toTextAliveJson(
  lyrics: Lyrics,
  timings: Timing[],
  base: TextAliveEntry["lyrics"],
): string {
  let index = 0;
  const phrases = lyrics.phrases.map((p) => ({
    words: p.words.map((w) => ({
      characters: w.chars.map((char) => {
        const [startTime, endTime] = timings[index++];
        return { char, startTime, endTime };
      }),
    })),
  }));
  return JSON.stringify({ lyrics: { ...base, phrases } }, null, 2);
}
