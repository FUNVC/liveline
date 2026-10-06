import { Button, Group, Modal, Progress, Stack, Text } from "@mantine/core";
import { useSyncExternalStore } from "react";
import type { AiSetupProgress } from "../playback/desktop";
import { ApiError } from "./api";

// 歌詞の分割と歌声の確認は、AI 環境（Python 環境とモデル）が要る。デスクトップアプリでは、使うときに
// 取得を案内して、取得できたら呼び出しをやり直す。取得の本体は Electron 側（desktop/electron/ai.mjs）

type State =
  | { phase: "closed" }
  | { phase: "confirm" }
  | { phase: "running"; progress: AiSetupProgress }
  | { phase: "failed"; message: string };

let state: State = { phase: "closed" };
const listeners = new Set<() => void>();
const setState = (next: State) => {
  state = next;
  listeners.forEach((l) => l());
};

// 案内を出している間の待ち。同時に複数の呼び出しが 503 になっても、案内は 1 つにする
let pending: Promise<boolean> | null = null;
let finish: (ok: boolean) => void = () => {};

function ensureSetup(): Promise<boolean> {
  pending ??= new Promise<boolean>((resolve) => {
    finish = (ok) => {
      pending = null;
      setState({ phase: "closed" });
      resolve(ok);
    };
    setState({ phase: "confirm" });
  });
  return pending;
}

async function runSetup() {
  const desktop = window.desktop;
  if (!desktop) return;
  setState({ phase: "running", progress: { label: "準備中", percent: null } });
  const off = desktop.onAiSetupProgress((progress) => setState({ phase: "running", progress }));
  const error = await desktop.aiSetup();
  off();
  if (error === null) finish(true);
  else setState({ phase: "failed", message: error });
}

// AI 環境が起動していなくて失敗したときに、取得を案内して、取得できたらもう一度 run を呼ぶ
export async function withAiSetup<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    // 503 は、server が AI 環境へつながらないとき。dev では task dev が起動するので、取得の対象にしない
    if (!(e instanceof ApiError && e.status === 503) || !(await window.desktop?.aiManaged())) throw e;
    if (!(await ensureSetup())) throw new Error("AI 環境の準備を中止しました");
    return run();
  }
}

export function AiSetupDialog() {
  const s = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
  const cancel = () => finish(false);
  return (
    <Modal
      opened={s.phase !== "closed"}
      onClose={s.phase === "running" ? () => {} : cancel}
      withCloseButton={s.phase !== "running"}
      closeOnClickOutside={false}
      closeOnEscape={s.phase !== "running"}
      title="AI 環境の準備"
      centered
    >
      {s.phase === "confirm" && (
        <Stack>
          <Text size="sm">
            歌詞の分割と歌声の確認には、AI 環境（Python 環境とモデル）が必要です。数 GB をダウンロードします。ダウンロードしますか？
          </Text>
          <Text size="xs" c="dimmed">
            ダウンロードにはネットワークが必要です。一度取得すれば、以降はネットワークなしで使えます。
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={cancel}>
              キャンセル
            </Button>
            <Button onClick={runSetup}>ダウンロードする</Button>
          </Group>
        </Stack>
      )}
      {s.phase === "running" && (
        <Stack>
          <Text size="sm">{s.progress.label}</Text>
          <Progress value={s.progress.percent ?? 100} animated={s.progress.percent === null} />
          <Text size="xs" c="dimmed">
            完了するまでこの画面を閉じないでください。
          </Text>
        </Stack>
      )}
      {s.phase === "failed" && (
        <Stack>
          <Text size="sm">AI 環境の準備に失敗しました。</Text>
          <Text size="xs" c="dimmed" style={{ whiteSpace: "pre-wrap" }}>
            {s.message}
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={cancel}>
              閉じる
            </Button>
            <Button onClick={runSetup}>もう一度試す</Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
