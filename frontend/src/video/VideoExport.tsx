import { Anchor, Button, Checkbox, Progress, Stack, Text } from "@mantine/core";
import { useRef, useState } from "react";
import type { Project } from "../shared/api";
import { exportVideo, type ExportProgress } from "./exporter";
import { notifyError } from "../shared/notify";
import type { VideoSettings } from "../shared/presets";
import type { Scene } from "./scene";

export function VideoExport({ project, scene, settings }: { project: Project; scene: Scene; settings: VideoSettings }) {
  const [confirmed, setConfirmed] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [running, setRunning] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const run = async () => {
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setUrl(null);
    try {
      setUrl(await exportVideo({ project, scene, settings, signal: controller.signal, onProgress: setProgress }));
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) notifyError(e);
    } finally {
      setRunning(false);
    }
  };

  return (
    <Stack gap="xs">
      <Checkbox
        size="xs"
        label="音源・歌詞・素材の利用権を確認済み"
        checked={confirmed}
        onChange={(e) => setConfirmed(e.currentTarget.checked)}
      />
      {running ? (
        <Button size="xs" variant="default" onClick={() => abortRef.current?.abort()}>
          取り消す
        </Button>
      ) : (
        <Button size="xs" disabled={!confirmed} onClick={run}>
          MP4 を書き出す
        </Button>
      )}
      {progress && running && (
        <>
          <Progress value={(progress.segment / progress.segments) * 100} size="sm" />
          <Text size="xs" c="dimmed">
            {progress.segment} / {progress.segments} 区間
            {progress.resumed > 0 && `（前回送信済みの ${progress.resumed} 区間を再利用）`}
          </Text>
        </>
      )}
      {url && (
        <Anchor size="sm" href={url} download>
          完成した MP4 をダウンロード
        </Anchor>
      )}
      <Text size="xs" c="dimmed">
        失敗や取り消しのあと、同じ設定でもう一度押すと続きから再開します。
      </Text>
    </Stack>
  );
}
