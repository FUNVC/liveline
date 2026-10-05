import type {
  AssetVersion,
  Job,
  LightingData,
  LightingVersion,
  LyricVersion,
  Live,
  LiveImageSlot,
  LiveSummary,
  MotionVersion,
  ProjectCore,
  ProjectSummary,
  SplitPhrase,
} from "@textalive/shared";
import type { VideoSettings } from "./presets";
import type { Alignment, ChorusSection, Lyrics, TextAliveEntry, Timing } from "./model";

export type Project = ProjectCore & {
  // TextAlive の原本（exportJsonDataEntry() の出力）
  textalive?: TextAliveEntry;
  lyrics?: Lyrics;
  lyricsSource?: "textalive" | "text";
  // 歌詞の文字順（句読点・空白を含む）のタイミング。original は変更しない。confirmed は編集・出力に使う
  // original は TextAlive から取り込んだ歌詞にだけある。テキストの歌詞は、見本タップから確定値を作るまで持たない
  timings?: { original?: Timing[]; confirmed: Timing[] };
  video?: VideoSettings;
  alignment: Alignment;
  chorusSections?: ChorusSection[];
  // 作業中の照明の演出データ。編集のたびに自動で保存する。ライブで使うのは、ここから登録したバージョン
  lighting?: LightingData;
  // 手で打った時刻（ローカル音源のミリ秒）。補正前の値。キーは単語の開始が "フレーズ番号-単語番号"、
  // 単語の 2 つ目以降の文字の開始が "フレーズ番号-単語番号-文字番号"、フレーズの終わりが "フレーズ番号-end"
  taps?: Record<string, number>;
};

type PackageProblem = { songName: string; asset: string; reason: string };

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`${init?.method ?? "GET"} ${url}: ${res.status}`);
  return res.json();
}

// 再生パッケージ API の呼び出し。失敗時は不足の一覧を含むメッセージのエラーにする。
// 取り込みで同じライブがあるときの 409 は、置き換えの確認に使うのでエラーにせず exists で返す
async function packageRequest(url: string, payload: unknown) {
  const res = await fetch(url, json("POST", payload));
  const body = await res.json().catch(() => null);
  if (res.status === 409 && body?.code === "live-exists") return { exists: true, body };
  if (!res.ok) {
    const lines = (body?.problems ?? []).map((p: PackageProblem) => `${p.songName}: ${p.asset}（${p.reason}）`);
    throw new Error([body?.detail ?? `${res.status}`, ...lines].join("\n"));
  }
  return { exists: false, body };
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export const api = {
  listProjects: () => request<ProjectSummary[]>("/api/projects"),
  createProject: (name: string) => request<Project>("/api/projects", json("POST", { name })),
  textaliveToken: () => request<{ token: string }>("/api/textalive-token").then((r) => r.token),
  splitLyrics: (text: string) =>
    request<{ phrases: SplitPhrase[] }>("/api/lyrics/split", json("POST", { text })).then((r) => r.phrases),
  lyricsReadings: (words: string[]) =>
    request<{ readings: string[] }>("/api/lyrics/readings", json("POST", { words })).then((r) => r.readings),
  getProject: (id: string) => request<Project>(`/api/projects/${id}`),
  saveProject: (project: Project) =>
    request<Project>(`/api/projects/${project.id}`, json("PUT", project)),
  uploadAudio: (id: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<Project>(`/api/projects/${id}/audio`, { method: "POST", body: form });
  },
  startCheck: (id: string, taps: Record<string, number>) =>
    request<{ jobId: string }>(`/api/projects/${id}/check`, json("POST", { taps })).then((r) => r.jobId),
  getJob: (jobId: string) => request<Job>(`/api/jobs/${jobId}`),
  cancelJob: (jobId: string) => request<unknown>(`/api/jobs/${jobId}/cancel`, { method: "POST" }),
  exportStatus: (id: string, signature: string) =>
    request<{ segments: number[]; done: boolean }>(`/api/projects/${id}/exports/${signature}`),
  putSegment: (id: string, signature: string, index: number, bytes: ArrayBuffer) =>
    request<unknown>(`/api/projects/${id}/exports/${signature}/segments/${index}`, { method: "PUT", body: bytes }),
  finishExport: (id: string, signature: string, count: number, durationMs: number) =>
    request<{ durationMs: number }>(`/api/projects/${id}/exports/${signature}/finish`, json("POST", { count, durationMs })),
  exportVideoUrl: (id: string, signature: string) => `/api/projects/${id}/exports/${signature}/video`,
  listVersions: (songId: string) => request<AssetVersion[]>(`/api/projects/${songId}/versions`),
  registerLyricVersion: (songId: string, signature: string, sceneHash: string) =>
    request<{ version: LyricVersion; created: boolean }>(
      `/api/projects/${songId}/versions/lyric`,
      json("POST", { signature, sceneHash }),
    ),
  // 数 GB になりうるので、フォームにせず本体にそのまま載せる
  uploadMotion: (songId: string, file: File) =>
    request<MotionVersion>(`/api/projects/${songId}/versions/motion?name=${encodeURIComponent(file.name)}`, {
      method: "POST",
      body: file,
    }),
  versionVideoUrl: (songId: string, versionId: string) => `/api/projects/${songId}/versions/${versionId}/video`,
  versionLightingUrl: (songId: string, versionId: string) => `/api/projects/${songId}/versions/${versionId}/lighting`,
  getLighting: (songId: string, versionId: string) =>
    request<LightingData>(`/api/projects/${songId}/versions/${versionId}/lighting`),
  // 保存のたびに新しいバージョンになる
  saveLighting: (songId: string, name: string, data: LightingData) =>
    request<LightingVersion>(`/api/projects/${songId}/versions/lighting`, json("POST", { name, data })),
  // 音源から拍を検出する（AI 環境が要る）。bpm を渡すと、そのテンポの等間隔の拍にする。検出できなければ beats は空
  detectBeats: (songId: string, bpm: number | null) =>
    request<{ beats: number[]; bpm: number | null }>(`/api/projects/${songId}/beats`, json("POST", { bpm })),
  listLives: () => request<LiveSummary[]>("/api/lives"),
  createLive: (name: string) => request<Live>("/api/lives", json("POST", { name })),
  getLive: (id: string) => request<Live>(`/api/lives/${id}`),
  saveLive: (live: Live) => request<Live>(`/api/lives/${live.id}`, json("PUT", live)),
  // 画像のファイル名は置き換えるたびに変わるので、query に付けて古い画像のキャッシュを避ける
  liveImageUrl: (liveId: string, slot: LiveImageSlot, file: string) =>
    `/api/lives/${liveId}/images/${slot}?f=${encodeURIComponent(file)}`,
  putLiveImage: (liveId: string, slot: LiveImageSlot, file: File) =>
    request<Live>(`/api/lives/${liveId}/images/${slot}?name=${encodeURIComponent(file.name)}`, { method: "PUT", body: file }),
  deleteLiveImage: (liveId: string, slot: LiveImageSlot) =>
    request<Live>(`/api/lives/${liveId}/images/${slot}`, { method: "DELETE" }),
  // 素材が足りないときの 409 は、不足の一覧を含むメッセージのエラーにする
  exportPackage: async (liveId: string, dir: string) => {
    const { body } = await packageRequest(`/api/lives/${liveId}/package`, { dir });
    return body as { dir: string; songs: number; files: number; bytes: number };
  },
  // 同じライブがすでにあるときは、置き換えの確認ができるよう exists: true を返す
  importPackage: async (dir: string, replaceLive: boolean) => {
    const { exists, body } = await packageRequest("/api/packages/import", { dir, replaceLive });
    if (exists) return { exists: true as const, name: body.name as string };
    return { exists: false as const, ...(body as { liveId: string; name: string; songs: number; files: number; bytes: number }) };
  },
  audioUrl: (id: string) => `/api/projects/${id}/audio`,
};
