import { useEffect, useRef, useState } from "react";
import { api, type Job } from "./api";
import { notifyError } from "./notify";

export type AlignState = { running: boolean; stage: string };

// AI 補正のジョブを開始し、完了まで 1 秒ごとに状態を確認する。
// 完了の通知は最新の onDone で行う（待っている間に編集された内容を上書きしないため）
export function useAlignJob(projectId: string, onDone: (result: NonNullable<Job["result"]>) => void) {
  const [jobId, setJobId] = useState<string | null>(null);
  const [stage, setStage] = useState("");
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    if (!jobId) return;
    const timer = setInterval(async () => {
      try {
        const job = await api.getJob(jobId);
        setStage(job.stage);
        if (job.status === "running") return;
        clearInterval(timer);
        setJobId(null);
        if (job.status === "done" && job.result) onDoneRef.current(job.result);
        else if (job.status === "failed") notifyError(job.error ?? "AI 補正に失敗しました");
      } catch (e) {
        clearInterval(timer);
        setJobId(null);
        notifyError(e);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [jobId]);

  return {
    running: jobId !== null,
    stage,
    start: async (biasMs: number) => {
      try {
        setStage("開始中");
        setJobId(await api.startAlign(projectId, biasMs));
      } catch (e) {
        notifyError(e);
      }
    },
    cancel: () => jobId && api.cancelJob(jobId),
  };
}
