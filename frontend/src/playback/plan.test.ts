import { DEFAULT_LIVE_SETTINGS, type AssetVersion, type Live } from "@liveline/shared";
import { describe, expect, it } from "vitest";
import { planFromLive, type SongSource } from "./plan";

const version = (id: string, kind: "lyric" | "motion"): AssetVersion =>
  kind === "lyric"
    ? { id, kind, name: "", createdAt: "", file: "", durationMs: 0, width: 1920, height: 1200, fps: 30, source: "export", audioSha256: "", sceneHash: "", signature: "" }
    : { id, kind, name: "", createdAt: "", file: "", durationMs: 0, width: 1920, height: 1080, fps: 30, lit: false };
const audio = (durationMs: number) => ({ path: "assets/audio.wav", originalName: "a.wav", durationMs, sha256: "" });
const live = (setlist: Live["setlist"]): Live => ({ id: "l", name: "l", setlist, settings: DEFAULT_LIVE_SETTINGS });
const item = (id: string, songId: string, lyric: string | null, motion: string | null) => ({ id, songId, lyricVersionId: lyric, motionVersionId: motion, lightingVersionId: null, lyricOffsetMs: 0, motionOffsetMs: 0 });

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
    expect(plan.songs[0].lyricUrl).toBe("/api/lives/l/songs/a/versions/la/video");
  });

  it("音源の URL には sha256 を付け、同じ尺で差し替えた音源を別の素材として区別する", () => {
    const urlOf = (sha256: string) =>
      planFromLive(live([item("1", "a", null, null)]), new Map([["a", { name: "曲A", audio: { ...audio(100_000), sha256 }, versions: [] }]])).plan.songs[0].audioUrl;
    expect(urlOf("x")).not.toBe(urlOf("y"));
  });

  it("音源の不足だけを問題にする。映像が選ばれていなければ URL は空で、問題にしない", () => {
    const { plan, problems } = planFromLive(live([item("1", "b", null, null), item("2", "noaudio", "ln", "mn"), item("3", "gone", null, null)]), sources);
    expect(problems).toEqual([
      { itemId: "2", songName: "無音源", asset: "音源", reason: "音源がありません" },
      { itemId: "3", songName: "（読み込めない曲）", asset: "音源", reason: "曲を読み込めません" },
    ]);
    expect(plan.songs[0]).toMatchObject({ lyricUrl: "", motionUrl: "" });
  });

  it("照明の演出データは必須ではない。選んだ場合だけ URL になり、見つからなければ問題にする", () => {
    const lighting: AssetVersion = { id: "li", kind: "lighting", name: "", createdAt: "", file: "", audioSha256: "" };
    const withLighting = new Map<string, SongSource>([["a", { name: "曲A", audio: audio(100_000), versions: [version("la", "lyric"), version("ma", "motion"), lighting] }]]);
    const lit = (id: string | null) => planFromLive(live([{ ...item("1", "a", "la", "ma"), lightingVersionId: id }]), withLighting);

    expect(lit(null)).toMatchObject({ problems: [], plan: { songs: [{ lightingUrl: "" }] } });
    expect(lit("li")).toMatchObject({ problems: [], plan: { songs: [{ lightingUrl: "/api/lives/l/songs/a/versions/li/lighting" }] } });
    expect(lit("missing").problems).toEqual([{ itemId: "1", songName: "曲A", asset: "照明の演出データ", reason: "選ばれたバージョンが見つかりません" }]);
    // 映像のバージョンは、照明には選べない
    expect(lit("la").problems).toHaveLength(1);
  });

  it("最新を選ぶと、その時点で一番新しいバージョンを使う。バージョンがなければ、映像も照明も空", () => {
    const src = new Map<string, SongSource>([["a", { name: "曲A", audio: audio(100_000), versions: [version("l1", "lyric"), version("l2", "lyric"), version("ma", "motion")] }]]);
    const latest = planFromLive(live([{ ...item("1", "a", "latest", "latest"), lightingVersionId: "latest" }]), src);
    expect(latest).toMatchObject({ problems: [], plan: { songs: [{ lyricUrl: "/api/lives/l/songs/a/versions/l2/video", lightingUrl: "" }] } });

    const none = planFromLive(live([{ ...item("1", "b", "latest", "latest"), lightingVersionId: "latest" }]), sources);
    expect(none).toMatchObject({ problems: [], plan: { songs: [{ motionUrl: "", lightingUrl: "" }] } });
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
