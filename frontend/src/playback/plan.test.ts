import { DEFAULT_LIVE_SETTINGS, type AssetVersion, type Live } from "@textalive/shared";
import { describe, expect, it } from "vitest";
import { planFromLive, type SongSource } from "./plan";

const version = (id: string, kind: "lyric" | "motion"): AssetVersion =>
  kind === "lyric"
    ? { id, kind, name: "", createdAt: "", file: "", durationMs: 0, width: 1920, height: 1200, fps: 30, audioSha256: "", sceneHash: "", signature: "" }
    : { id, kind, name: "", createdAt: "", file: "", durationMs: 0, width: 1920, height: 1080, fps: 30 };
const audio = (durationMs: number) => ({ path: "assets/audio.wav", originalName: "a.wav", durationMs, sha256: "" });
const live = (setlist: Live["setlist"]): Live => ({ id: "l", name: "l", setlist, settings: DEFAULT_LIVE_SETTINGS });
const item = (id: string, songId: string, lyric: string | null, motion: string | null) => ({ id, songId, lyricVersionId: lyric, motionVersionId: motion, lightingVersionId: null });

const sources = new Map<string, SongSource>([
  ["a", { name: "曲A", audio: audio(100_000), versions: [version("la", "lyric"), version("ma", "motion")] }],
  ["b", { name: "曲B", audio: audio(50_000), versions: [version("lb", "lyric")] }],
  ["noaudio", { name: "無音源", audio: null, versions: [version("ln", "lyric"), version("mn", "motion")] }],
]);

describe("planFromLive", () => {
  it("素材がそろっていれば、尺から曲の位置を決めて問題はない", () => {
    const { plan, problems } = planFromLive(live([item("1", "a", "la", "ma"), item("2", "a", "la", "ma")]), sources);
    expect(problems).toEqual([]);
    expect(plan.songs.map((s) => s.startSec)).toEqual([0, 100]);
    expect(plan.totalSec).toBe(200);
    expect(plan.songs[0].lyricUrl).toBe("/api/projects/a/versions/la/video");
  });

  it("音源・リリック映像・モーション映像の不足を曲と素材ごとに挙げる", () => {
    const { problems } = planFromLive(live([item("1", "b", null, null), item("2", "noaudio", "ln", "mn"), item("3", "gone", null, null)]), sources);
    expect(problems).toEqual([
      { itemId: "1", songName: "曲B", asset: "リリック映像", reason: "バージョンが選ばれていません" },
      { itemId: "1", songName: "曲B", asset: "モーション映像", reason: "バージョンが選ばれていません" },
      { itemId: "2", songName: "無音源", asset: "音源", reason: "音源がありません" },
      { itemId: "3", songName: "（読み込めない曲）", asset: "音源", reason: "曲を読み込めません" },
    ]);
  });

  it("種類の違うバージョンや存在しないバージョンは見つからない扱い", () => {
    const { problems } = planFromLive(live([item("1", "a", "ma", "missing")]), sources);
    expect(problems.map((p) => [p.asset, p.reason])).toEqual([
      ["リリック映像", "選ばれたバージョンが見つかりません"],
      ["モーション映像", "選ばれたバージョンが見つかりません"],
    ]);
  });

  it("セットリストが空なら再生できない", () => {
    expect(planFromLive(live([]), sources).problems).toHaveLength(1);
  });
});
