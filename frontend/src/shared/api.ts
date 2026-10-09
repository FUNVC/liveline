import { upgradeLighting, type StoredLightingData } from "../lighting/editing";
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
  OutputSettings,
  PackageDiff,
  ProjectCore,
  ProjectSummary,
  SetlistItem,
  SplitPhrase,
} from "@liveline/shared";
import { upgradeVideo, type VideoSettings } from "./presets";
import { serial } from "./serial";
import type { Alignment, ChorusSection, Lyrics, TextAliveEntry, Timing } from "./model";

export type Project = ProjectCore & {
  // TextAlive の原本（exportJsonDataEntry() の出力）
  textalive?: TextAliveEntry;
  lyrics?: Lyrics;
  lyricsSource?: "textalive" | "text";
  // 歌詞の文字順（句読点・空白を含む）のタイミング。original は変更しない。confirmed は編集・出力に使う
  // original は TextAlive から取り込んだ歌詞にだけある。テキストの歌詞は、見本タップを打つまで持たない
  timings?: { original?: Timing[]; confirmed: Timing[] };
  video?: VideoSettings;
  alignment: Alignment;
  chorusSections?: ChorusSection[];
  // 作業中の照明の演出データ。編集のたびに自動で保存する。ライブで使うのは、ここから登録したバージョン
  lighting?: StoredLightingData;
  // 打った時刻（ローカル音源のミリ秒）。確定値の開始と同じ値で、確定値を動かすと一緒に変わる。キーは単語の開始が "フレーズ番号-単語番号"、
  // 単語の 2 つ目以降の文字の開始が "フレーズ番号-単語番号-文字番号"、フレーズの終わりが "フレーズ番号-end"
  taps?: Record<string, number>;
};


const upgradeProject = (project: Project): Project => (project.video ? { ...project, video: upgradeVideo(project.video) } : project);

export type PackageSongChoice = { itemId: string; audio: boolean; versionIds: string[] };

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) throw new ApiError(res.status, `${init?.method ?? "GET"} ${url}: ${res.status}`);
  return res.json();
}

// エクスポート・インポート API の呼び出し。
// 取り込みで同じライブがあるときの 409 は、置き換えの確認に使うのでエラーにせず exists で返す
async function packageRequest(url: string, payload: unknown) {
  const res = await fetch(url, json("POST", payload));
  const body = await res.json().catch(() => null);
  if (res.status === 409 && body?.code === "live-exists") return { exists: true, body };
  if (!res.ok) throw new Error(body?.detail ?? `${res.status}`);
  return { exists: false, body };
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

// 曲はライブの中にある
const songUrl = (liveId: string, songId: string) => `/api/lives/${liveId}/songs/${songId}`;

// ライブへの保存は、送り元（ライブページ・曲ページ・再生の出力設定）が違っても、この列で順番に送る
export const saveLiveInOrder = serial();

export const api = {
  listSongs: (liveId: string) => request<ProjectSummary[]>(`/api/lives/${liveId}/songs`),
  createSong: (liveId: string, name: string) => request<Project>(`/api/lives/${liveId}/songs`, json("POST", { name })),
  textaliveToken: () => request<{ token: string }>("/api/textalive-token").then((r) => r.token),
  splitLyrics: (text: string) =>
    request<{ phrases: SplitPhrase[] }>("/api/lyrics/split", json("POST", { text })).then((r) => r.phrases),
  lyricsReadings: (words: string[]) =>
    request<{ readings: string[] }>("/api/lyrics/readings", json("POST", { words })).then((r) => r.readings),
  getProject: (liveId: string, id: string) => request<Project>(songUrl(liveId, id)).then(upgradeProject),
  saveProject: (liveId: string, project: Project) => request<Project>(songUrl(liveId, project.id), json("PUT", project)),
  uploadAudio: (liveId: string, id: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<Project>(`${songUrl(liveId, id)}/audio`, { method: "POST", body: form }).then(upgradeProject);
  },
  startCheck: (liveId: string, id: string, taps: Record<string, number>) =>
    request<{ jobId: string }>(`${songUrl(liveId, id)}/check`, json("POST", { taps })).then((r) => r.jobId),
  getJob: (jobId: string) => request<Job>(`/api/jobs/${jobId}`),
  // 実行中の歌声の確認のジョブ。再読み込みのあとでも取り消せるようにするため
  runningJob: () => request<{ jobId: string | null }>("/api/jobs/running"),
  cancelJob: (jobId: string) => request<unknown>(`/api/jobs/${jobId}/cancel`, { method: "POST" }),
  exportStatus: (liveId: string, id: string, signature: string) =>
    request<{ segments: number[]; done: boolean }>(`${songUrl(liveId, id)}/exports/${signature}`),
  putSegment: (liveId: string, id: string, signature: string, index: number, bytes: ArrayBuffer) =>
    request<unknown>(`${songUrl(liveId, id)}/exports/${signature}/segments/${index}`, { method: "PUT", body: bytes }),
  finishExport: (liveId: string, id: string, signature: string, count: number, durationMs: number) =>
    request<{ durationMs: number }>(`${songUrl(liveId, id)}/exports/${signature}/finish`, json("POST", { count, durationMs })),
  exportVideoUrl: (liveId: string, id: string, signature: string) => `${songUrl(liveId, id)}/exports/${signature}/video`,
  listVersions: (liveId: string, songId: string) => request<AssetVersion[]>(`${songUrl(liveId, songId)}/versions`),
  registerLyricVersion: (liveId: string, songId: string, signature: string, sceneHash: string) =>
    request<{ version: LyricVersion; created: boolean }>(
      `${songUrl(liveId, songId)}/versions/lyric`,
      json("POST", { signature, sceneHash }),
    ),
  // 数 GB になりうるので、フォームにせず本体にそのまま載せる
  uploadMotion: (liveId: string, songId: string, file: File, lit: boolean) =>
    request<MotionVersion>(`${songUrl(liveId, songId)}/versions/motion?name=${encodeURIComponent(file.name)}${lit ? "&lit=1" : ""}`, {
      method: "POST",
      body: file,
    }),
  importLyric: (liveId: string, songId: string, file: File) =>
    request<LyricVersion>(`${songUrl(liveId, songId)}/versions/lyric/import?name=${encodeURIComponent(file.name)}`, {
      method: "POST",
      body: file,
    }),
  versionVideoUrl: (liveId: string, songId: string, versionId: string) => `${songUrl(liveId, songId)}/versions/${versionId}/video`,
  versionLightingUrl: (liveId: string, songId: string, versionId: string) => `${songUrl(liveId, songId)}/versions/${versionId}/lighting`,
  getLighting: (liveId: string, songId: string, versionId: string) =>
    request<StoredLightingData>(`${songUrl(liveId, songId)}/versions/${versionId}/lighting`).then(upgradeLighting),
  // 保存のたびに新しいバージョンになる
  saveLighting: (liveId: string, songId: string, name: string, data: LightingData) =>
    request<LightingVersion>(`${songUrl(liveId, songId)}/versions/lighting`, json("POST", { name, data })),
  // 音源から拍を検出する（AI 環境が要る）。bpm を渡すと、そのテンポの等間隔の拍にする。検出できなければ beats は空
  detectBeats: (liveId: string, songId: string, bpm: number | null) =>
    request<{ beats: number[]; bpm: number | null }>(`${songUrl(liveId, songId)}/beats`, json("POST", { bpm })),
  listLives: () => request<LiveSummary[]>("/api/lives"),
  createLive: (name: string) => request<Live>("/api/lives", json("POST", { name })),
  getLive: (id: string) => request<Live>(`/api/lives/${id}`),
  saveLive: (live: Live) => request<Live>(`/api/lives/${live.id}`, json("PUT", live)),
  // セットリストの 1 項目だけを変える。サーバーが保存の直前のライブに重ねるので、ほかの項目や並びを巻き戻さない
  saveSetlistItem: (liveId: string, itemId: string, patch: Partial<Omit<SetlistItem, "id" | "songId">>) =>
    request<Live>(`/api/lives/${liveId}/setlist/${itemId}`, json("PATCH", patch)),
  // 出力の設定は再生中にも変えるので、セットリストなどとは別に保存する
  saveOutputs: (liveId: string, outputs: OutputSettings) => request<Live>(`/api/lives/${liveId}/outputs`, json("PUT", outputs)),
  // 画像のファイル名は置き換えるたびに変わるので、query に付けて古い画像のキャッシュを避ける
  liveImageUrl: (liveId: string, slot: LiveImageSlot, file: string) =>
    `/api/lives/${liveId}/images/${slot}?f=${encodeURIComponent(file)}`,
  putLiveImage: (liveId: string, slot: LiveImageSlot, file: File) =>
    request<Live>(`/api/lives/${liveId}/images/${slot}?name=${encodeURIComponent(file.name)}`, { method: "PUT", body: file }),
  deleteLiveImage: (liveId: string, slot: LiveImageSlot) =>
    request<Live>(`/api/lives/${liveId}/images/${slot}`, { method: "DELETE" }),
  // songs は、書き出すセットリストの項目と、その曲に入れる要素（音源と、素材バージョンの id）
  exportPackage: async (liveId: string, file: string, songs: PackageSongChoice[]) => {
    const { body } = await packageRequest(`/api/lives/${liveId}/package`, { file, songs });
    return body as { file: string; songs: number; files: number; bytes: number };
  },
  // 同じライブがすでにあるときの同期。zip との違いを調べ、選んだ要素だけを取り込む
  inspectPackage: async (file: string) => (await packageRequest("/api/packages/inspect", { file })).body as PackageDiff,
  mergePackage: async (file: string, keys: string[]) =>
    (await packageRequest("/api/packages/merge", { file, keys })).body as { applied: number; backup: string | null },
  // 同じライブがすでにあるときは、置き換えの確認ができるよう exists: true を返す
  importPackage: async (file: string, replaceLive: boolean) => {
    const { exists, body } = await packageRequest("/api/packages/import", { file, replaceLive });
    if (exists) return { exists: true as const, name: body.name as string };
    return { exists: false as const, ...(body as { liveId: string; name: string; songs: number; files: number; bytes: number }) };
  },
  audioUrl: (liveId: string, id: string) => `${songUrl(liveId, id)}/audio`,
};
