// 歌声で確認するジョブ。AI 側は一度に 1 つしか動かさないので、画面の外（モジュール）に 1 つだけ持つ。
// 曲ページを離れても完了まで追い、本番再生を始める前に終えておく処理として画面の外から調べる
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { CheckResult } from "@liveline/shared";
import { api } from "../shared/api";
import { withAiSetup } from "../shared/aiSetup";
import { notifyError } from "../shared/notify";

type OnDone = (result: CheckResult, taps: Record<string, number>) => void;

type CheckJob = {
  // 確認している曲。再読み込みの前に始めたジョブは、どの曲か分からないので null
  projectId: string | null;
  // 開始を頼んでから id が返るまでは null
  jobId: string | null;
  stage: string;
  // 確認を始めたときのタップ。待っている間に打ち直されたかを、あとで見分けるため
  taps: Record<string, number>;
};

let current: CheckJob | null = null;
const listeners = new Set<() => void>();
// 曲ごとの、結果を受け取る画面。結果は楽曲に保存しないので、受け取る画面がない曲の結果は捨てる
const receivers = new Map<string, OnDone>();

function set(next: CheckJob | null) {
  current = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const checkRunning = () => current !== null;

// 完了まで 1 秒ごとに状態を確認する
function follow(jobId: string) {
  // 応答が 1 秒より遅いと次の確認が重なるので、前の応答を待つ
  let polling = false;
  const timer = setInterval(async () => {
    if (polling) return;
    polling = true;
    try {
      const job = await api.getJob(jobId);
      if (current?.jobId !== jobId) return clearInterval(timer);
      if (job.status === "running") {
        set({ ...current!, stage: job.stage });
        return;
      }
      clearInterval(timer);
      const { projectId, taps } = current!;
      set(null);
      if (job.status === "done" && job.result && projectId) receivers.get(projectId)?.(job.result, taps);
      else if (job.status === "failed") notifyError(job.error ?? "歌声の確認に失敗しました");
    } catch (e) {
      clearInterval(timer);
      set(null);
      notifyError(e);
    } finally {
      polling = false;
    }
  }, 1000);
}

async function start(liveId: string, projectId: string, taps: Record<string, number>) {
  if (current) return;
  set({ projectId, jobId: null, stage: "開始中", taps });
  try {
    const jobId = await withAiSetup(() => api.startCheck(liveId, projectId, taps));
    set({ ...current!, jobId });
    follow(jobId);
  } catch (e) {
    set(null);
    notifyError(e);
  }
}

function cancel() {
  if (current?.jobId) api.cancelJob(current.jobId).catch(notifyError);
}

/** 再読み込みの前に始めたジョブが動いていれば、取り消せるよう追い直す */
export function adoptRunningCheck() {
  api
    .runningJob()
    .then(({ jobId }) => {
      if (!jobId || current) return;
      set({ projectId: null, jobId, stage: "", taps: {} });
      follow(jobId);
    })
    // AI 環境がないときは失敗するが、そのときはジョブも動いていない
    .catch(() => {});
}

export function useCheckJob(liveId: string, projectId: string, onDone: OnDone) {
  const job = useSyncExternalStore(subscribe, () => current);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    const receive: OnDone = (result, taps) => onDoneRef.current(result, taps);
    receivers.set(projectId, receive);
    return () => {
      if (receivers.get(projectId) === receive) receivers.delete(projectId);
    };
  }, [projectId]);

  return {
    running: job !== null && job.projectId === projectId,
    // ほかの曲（または再読み込みの前）の確認が動いている。終わるか取り消すまで、新しい確認は始められない
    elsewhere: job !== null && job.projectId !== projectId,
    stage: job?.stage ?? "",
    start: (taps: Record<string, number>) => start(liveId, projectId, taps),
    cancel,
  };
}
