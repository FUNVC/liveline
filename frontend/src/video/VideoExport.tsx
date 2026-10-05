import { Anchor, Button, Checkbox, Progress, Stack, Text } from "@mantine/core";
import { useState } from "react";
import type { Project } from "../shared/api";
import type { VideoSettings } from "../shared/presets";
import { usePlaying } from "../playback/engine";
import { cancelExport, startExport, useExportJob } from "./exportJobs";
import type { Scene } from "./scene";
import { useSongLiveId } from "../shared/songLive";

export function VideoExport({ project, scene, settings }: { project: Project; scene: Scene; settings: VideoSettings }) {
  const liveId = useSongLiveId();
  const [confirmed, setConfirmed] = useState(false);
  const job = useExportJob(project.id);
  const playing = usePlaying();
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
        <Button size="xs" disabled={!confirmed || playing} onClick={() => startExport(liveId, project, scene, settings)}>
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
      {job?.result && (
        <>
          <Text size="xs">
            {job.result.created
              ? `リリック映像のバージョン「${job.result.version.name}」として登録しました。`
              : "同じ内容の書き出しがすでにバージョンとして登録されています。"}
          </Text>
          <Anchor size="sm" href={job.result.url} download>
            完成した MP4 をダウンロード
          </Anchor>
        </>
      )}
      <Text size="xs" c="dimmed">
        完成した動画は、この曲の新しいリリック映像バージョンとして登録されます。ライブで使うバージョンは「素材・バージョン」で選びます。
        失敗や取り消しのあと、同じ設定でもう一度押すと続きから再開します。書き出し中に別のタブや曲へ移っても止まりません。
        本番再生中は書き出せません。
      </Text>
    </Stack>
  );
}
