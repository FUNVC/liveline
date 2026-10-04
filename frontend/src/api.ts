import type { VideoSettings } from "./presets";
import type { Alignment, ChorusSection, Lyrics, TextAliveEntry, Timing } from "./model";

export type AudioInfo = {
  path: string;
  originalName: string;
  durationMs: number;
  sha256: string;
};

export type AiInfo = {
  confidence: Record<string, number>;
  estimated: Alignment;
  biasMs: number;
  matched: number;
  words: number;
};

export type Job = {
  status: "running" | "done" | "failed" | "cancelled";
  stage: string;
  error: string | null;
  result: (AiInfo & { candidate: Timing[] }) | null;
};

export type Project = {
  schemaVersion: number;
  id: string;
  name: string;
  audio: AudioInfo | null;
  // TextAlive の原本（exportJsonDataEntry() の出力）
  textalive?: TextAliveEntry;
  lyrics?: Lyrics;
  lyricsSource?: "textalive" | "text";
  // 歌詞の文字順（句読点・空白を含む）のタイミング。original は変更しない。confirmed は編集・出力に使う
  // candidate は AI の提案。確定値と違う単語だけが候補として表示され、採用すると confirmed に入る
  // original は TextAlive から取り込んだ歌詞にだけある
  timings?: { original?: Timing[]; confirmed: Timing[]; candidate?: Timing[] };
  // AI 補正の結果のうち、候補以外。confidence のキーは "フレーズ番号-単語番号"
  ai?: AiInfo;
  video?: VideoSettings;
  alignment: Alignment;
  chorusSections?: ChorusSection[];
  // 手で打った単語の開始時刻（ローカル音源のミリ秒）。キーは "フレーズ番号-単語番号"。AI 補正の入力と精度の評価に使う
  taps?: Record<string, number>;
};

export type SplitPhrase = { words: string[]; blockStart: boolean };

export type ProjectSummary = { id: string; name: string };

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`${init?.method ?? "GET"} ${url}: ${res.status}`);
  return res.json();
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
  startAlign: (id: string, biasMs: number) =>
    request<{ jobId: string }>(`/api/projects/${id}/align`, json("POST", { biasMs })).then((r) => r.jobId),
  getJob: (jobId: string) => request<Job>(`/api/jobs/${jobId}`),
  cancelJob: (jobId: string) => request<unknown>(`/api/jobs/${jobId}/cancel`, { method: "POST" }),
  exportStatus: (id: string, signature: string) =>
    request<{ segments: number[]; done: boolean }>(`/api/projects/${id}/exports/${signature}`),
  putSegment: (id: string, signature: string, index: number, bytes: ArrayBuffer) =>
    request<unknown>(`/api/projects/${id}/exports/${signature}/segments/${index}`, { method: "PUT", body: bytes }),
  finishExport: (id: string, signature: string, count: number, durationMs: number) =>
    request<{ durationMs: number }>(`/api/projects/${id}/exports/${signature}/finish`, json("POST", { count, durationMs })),
  exportVideoUrl: (id: string, signature: string) => `/api/projects/${id}/exports/${signature}/video`,
  audioUrl: (id: string) => `/api/projects/${id}/audio`,
};
