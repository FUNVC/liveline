// セットリストを 1 本の連続した時間軸（ライブの位置）にする。曲間に待ち時間は入れない

export type Span = { startSec: number; durationSec: number };

export type PlanSong = Span & {
  itemId: string;
  songId: string;
  name: string;
  audioUrl: string;
  lyricUrl: string;
  motionUrl: string;
  // モーション映像がムービングLEDの焼き込み済みか。操作画面のプレビューで、光を重ねるかを決める
  motionLit: boolean;
  // 動画の位置 = 曲の位置 + オフセット
  lyricOffsetSec: number;
  motionOffsetSec: number;
  // 照明の演出データ。選ばれていなければ空
  lightingUrl: string;
};

export type Plan = { songs: PlanSong[]; totalSec: number };

export function buildPlan(songs: Omit<PlanSong, "startSec">[]): Plan {
  let startSec = 0;
  const placed = songs.map((song) => {
    const placedSong = { ...song, startSec };
    startSec += song.durationSec;
    return placedSong;
  });
  return { songs: placed, totalSec: startSec };
}

/**
 * 2 つの計画で、曲順・尺・素材が同じか。曲名は位置の対応に関係しないので比べない。
 * PlanSong に項目を足したときに比較から漏れないよう、曲名以外は全部比べる
 */
export function samePlan(a: Plan, b: Plan): boolean {
  return (
    a.songs.length === b.songs.length &&
    a.songs.every((song, i) => (Object.keys(song) as (keyof PlanSong)[]).every((key) => key === "name" || song[key] === b.songs[i][key]))
  );
}

/** 再生する範囲。通しは指定曲からセットリストの最後まで、リハーサルは指定曲だけ */
export type Mode = "live" | "rehearsal";
export type Range = { startSec: number; endSec: number; firstIndex: number };

export function rangeFor(plan: Plan, mode: Mode, index: number): Range {
  const song = plan.songs[index];
  return { startSec: song.startSec, endSec: mode === "live" ? plan.totalSec : song.startSec + song.durationSec, firstIndex: index };
}

/** posSec を含む曲の番号。範囲外は先頭か末尾の曲 */
export function songIndexAt(spans: readonly Span[], posSec: number): number {
  for (let i = spans.length - 1; i > 0; i--) {
    if (posSec >= spans[i].startSec) return i;
  }
  return 0;
}
