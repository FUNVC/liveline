export type AudioInfo = {
  path: string;
  originalName: string;
  durationMs: number;
  sha256: string;
};

export type Project = {
  schemaVersion: number;
  id: string;
  name: string;
  audio: AudioInfo | null;
};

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
  getProject: (id: string) => request<Project>(`/api/projects/${id}`),
  saveProject: (project: Project) =>
    request<Project>(`/api/projects/${project.id}`, json("PUT", project)),
  uploadAudio: (id: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<Project>(`/api/projects/${id}/audio`, { method: "POST", body: form });
  },
  audioUrl: (id: string) => `/api/projects/${id}/audio`,
};
