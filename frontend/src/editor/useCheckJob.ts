import { useEffect, useRef, useState } from "react";
import type { CheckResult } from "@textalive/shared";
import { api } from "../shared/api";
import { withAiSetup } from "../shared/aiSetup";
import { notifyError } from "../shared/notify";

// 動いている確認のジョブ。本番再生を始める前に終えておく処理として、画面の外から調べる
const runningJobs = new Set<string>();
export const runningCheckCount = () => runningJobs.size;

// 歌声で確認するジョブを開始し、完了まで 1 秒ごとに状態を確認する。
// 完了の通知は、確認を始めたときのタップと一緒に行う（待っている間に打ち直されたかを、あとで見分けるため）
export function useCheckJob(
  liveId: string,
  projectId: string,
  onDone: (result: CheckResult, taps: Record<string, number>) => void,
) {
  const [jobId, setJobId] = useState<string | null>(null);
  const [stage, setStage] = useState("");
  const tapsRef = useRef<Record<string, number>>({});
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    if (!jobId) return;
    runningJobs.add(jobId);
    const timer = setInterval(async () => {
      try {
        const job = await api.getJob(jobId);
        setStage(job.stage);
        if (job.status === "running") return;
        clearInterval(timer);
        setJobId(null);
        if (job.status === "done" && job.result) onDoneRef.current(job.result, tapsRef.current);
        else if (job.status === "failed") notifyError(job.error ?? "歌声の確認に失敗しました");
      } catch (e) {
        clearInterval(timer);
        setJobId(null);
        notifyError(e);
      }
    }, 1000);
    return () => {
      clearInterval(timer);
      runningJobs.delete(jobId);
    };
  }, [jobId]);

  return {
    running: jobId !== null,
    stage,
    start: async (taps: Record<string, number>) => {
      try {
        setStage("開始中");
        tapsRef.current = taps;
        setJobId(await withAiSetup(() => api.startCheck(liveId, projectId, taps)));
      } catch (e) {
        notifyError(e);
      }
    },
    cancel: () => jobId && api.cancelJob(jobId),
  };
}
