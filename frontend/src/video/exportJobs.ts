// 書き出しの状態を楽曲ごとに画面の外で持つ。Editor やタブが作り直されても書き出しは止まらず、
// 書き出し先は開始したときの楽曲のまま
import { useSyncExternalStore } from "react";
import type { Project } from "../shared/api";
import { notifyError } from "../shared/notify";
import type { VideoSettings } from "../shared/presets";
import { exportVideo, type ExportProgress, type ExportResult } from "./exporter";
import type { Scene } from "./scene";

export type ExportJob = {
  projectId: string;
  projectName: string;
  running: boolean;
  progress: ExportProgress | null;
  result: ExportResult | null;
  controller: AbortController;
};

let jobs: ReadonlyMap<string, ExportJob> = new Map();
const listeners = new Set<() => void>();

function set(projectId: string, patch: Partial<ExportJob>) {
  const next = new Map(jobs);
  next.set(projectId, { ...jobs.get(projectId)!, ...patch });
  jobs = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function startExport(liveId: string, project: Project, scene: Scene, settings: VideoSettings) {
  if (jobs.get(project.id)?.running) return;
  const controller = new AbortController();
  set(project.id, { projectId: project.id, projectName: project.name, running: true, progress: null, result: null, controller });
  exportVideo({
    liveId,
    project,
    scene,
    settings,
    signal: controller.signal,
    onProgress: (progress) => set(project.id, { progress }),
  })
    .then((result) => set(project.id, { result }))
    .catch((e) => {
      if (!(e instanceof DOMException && e.name === "AbortError")) notifyError(e);
    })
    .finally(() => set(project.id, { running: false }));
}

export function cancelExport(projectId: string) {
  jobs.get(projectId)?.controller.abort();
}

export const runningExportCount = () => [...jobs.values()].filter((job) => job.running).length;

export function useExportJob(projectId: string): ExportJob | undefined {
  return useSyncExternalStore(subscribe, () => jobs.get(projectId));
}

export function useRunningExports(): ExportJob[] {
  const all = useSyncExternalStore(subscribe, () => jobs);
  return [...all.values()].filter((job) => job.running);
}
