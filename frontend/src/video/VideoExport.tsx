import { Anchor, Button, Checkbox, Progress, Stack, Text } from "@mantine/core";
import { useState } from "react";
import type { Project } from "../shared/api";
import type { VideoSettings } from "../shared/presets";
import { cancelExport, startExport, useExportJob } from "./exportJobs";
import type { Scene } from "./scene";

export function VideoExport({ project, scene, settings }: { project: Project; scene: Scene; settings: VideoSettings }) {
  const [confirmed, setConfirmed] = useState(false);
  const job = useExportJob(project.id);
  const running = job?.running ?? false;
  const progress = job?.progress;

  return (
    <Stack gap="xs">
      <Checkbox
        size="xs"
        label="音源・歌詞・素材の利用権を確認済み"
        checked={confirmed}
        onChange={(e) => setConfirmed(e.currentTarget.checked)}
      />
      {running ? (
        <Button size="xs" variant="default" onClick={() => cancelExport(project.id)}>
          取り消す
        </Button>
      ) : (
        <Button size="xs" disabled={!confirmed} onClick={() => startExport(project, scene, settings)}>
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
      {job?.url && (
        <Anchor size="sm" href={job.url} download>
          完成した MP4 をダウンロード
        </Anchor>
      )}
      <Text size="xs" c="dimmed">
        失敗や取り消しのあと、同じ設定でもう一度押すと続きから再開します。書き出し中に別のタブや曲へ移っても止まりません。
      </Text>
    </Stack>
  );
}
