// リリックビデオ・モデルビデオのタブ。本番で使うバージョンの選択、動画の取り込み、開始オフセット、音源に合わせたプレビュー

import { Button, Switch, FileButton, Group, Stack, Text, Title } from "@mantine/core";
import { useEffect, useState, type RefObject } from "react";
import type { LyricVersion, MotionVersion } from "@liveline/shared";
import { LYRIC_SIZE } from "../lighting/rig";
import { useEngine } from "../playback/engine";
import { drawLyricScreen, drawMotionScreen } from "../stage/draw";
import { ScreenCanvas } from "../stage/ScreenCanvas";
import { api, type Project } from "../shared/api";
import { CommitNumber } from "../shared/CommitNumber";
import { formatDateTime, formatTime } from "../shared/format";
import { notifyError } from "../shared/notify";
import { useSongLiveId } from "../shared/songLive";
import { lyricMismatches, motionDurationDiffers } from "../versions/status";
import { sceneHash } from "./hash";
import { sceneOf } from "./scene";
import type { SongVideos } from "./useSongVideos";
import { useSyncedVideo } from "./useSyncedVideo";
import { VersionSelect } from "./VersionSelect";

const VIDEO_ACCEPT = "video/mp4,video/quicktime,video/webm";

const describeVideo = (v: LyricVersion | MotionVersion) =>
  `${v.name}${v.kind === "motion" && v.lit ? " ［照明入り］" : ""}（${formatDateTime(v.createdAt)}、${v.width}×${v.height} ${v.fps}fps）`;

export function VersionTab({
  kind,
  project,
  videos,
  audioRef,
}: {
  kind: "lyric" | "motion";
  project: Project;
  videos: SongVideos;
  audioRef: RefObject<HTMLAudioElement | null>;
}) {
  const liveId = useSongLiveId();
  const { session } = useEngine();
  const { item, update } = videos;
  // 本番の再生中は、選択を変えない
  const locked = session.status === "playing";
  const [lit, setLit] = useState(false);
  const [importing, setImporting] = useState(false);

  const isLyric = kind === "lyric";
  const list = videos.versions.filter((v): v is LyricVersion | MotionVersion => v.kind === kind);
  const selected = isLyric ? (item?.lyricVersionId ?? null) : (item?.motionVersionId ?? null);
  const version = isLyric ? videos.lyric : videos.motion;
  const offsetMs = (isLyric ? item?.lyricOffsetMs : item?.motionOffsetMs) ?? 0;

  const importFile = async (file: File | null) => {
    if (!file) return;
    setImporting(true);
    try {
      videos.addVersion(isLyric ? await api.importLyric(liveId, project.id, file) : await api.uploadMotion(liveId, project.id, file, lit));
    } catch (e) {
      notifyError(e);
    } finally {
      setImporting(false);
    }
  };

  const frame = useSyncedVideo(version ? api.versionVideoUrl(liveId, project.id, version.id) : null, audioRef, offsetMs / 1000);

  return (
    <Stack gap="md">
      <Stack gap="xs">
        <Title order={5}>本番で使うバージョン</Title>
        {item ? (
          <VersionSelect
            disabled={locked}
            versions={list}
            selected={selected}
            onSelect={(id) => update(isLyric ? { lyricVersionId: id } : { motionVersionId: id })}
            describe={describeVideo}
          />
        ) : (
          <Text size="xs" c="dimmed">
            この曲はセットリストにありません。ライブのセットリストに追加すると、本番で使うバージョンを選べます。
          </Text>
        )}
        {version && isLyric && <LyricWarnings project={project} version={version as LyricVersion} />}
        {version && !isLyric && project.audio && motionDurationDiffers(version as MotionVersion, project.audio.durationMs, offsetMs) && (
          <Text size="xs" c="yellow">
            動画の尺（{formatTime(version.durationMs)}）が、開始オフセットを引いても曲の尺と違います
          </Text>
        )}
      </Stack>

      <Stack gap="xs">
        <Title order={5}>取り込み</Title>
        <Group align="center">
          <FileButton accept={VIDEO_ACCEPT} onChange={importFile}>
            {(props) => (
              <Button size="xs" variant="light" loading={importing} {...props}>
                動画を新しいバージョンとして取り込む
              </Button>
            )}
          </FileButton>
          {!isLyric && (
            <Switch size="xs" checked={lit} onChange={(e) => setLit(e.currentTarget.checked)} label="照明入り（Blender でムービングLEDを焼き込んだもの）" />
          )}
        </Group>
        {isLyric && (
          <Text size="xs" c="dimmed">
            {LYRIC_SIZE.join("×")} の動画は、左半分を左画面、右半分を右画面へ自動で分割します。各画面の中央に1920×540で表示し、上下は照明用の余白になります。取り込み後に「本番で使うバージョン」で選んでください。
          </Text>
        )}
      </Stack>

      <Stack gap="xs">
        <Title order={5}>開始オフセット</Title>
        <Group align="flex-end" gap="xs">
          <CommitNumber value={offsetMs} step={10} width={140} suffix=" ms" disabled={!item || locked} onCommit={(v) => update(isLyric ? { lyricOffsetMs: v } : { motionOffsetMs: v })} />
          <Text size="xs" c="dimmed">
            動画の位置 = 曲の位置 + オフセット。動画の頭に曲より前の部分がある素材は、プラスにします。動画の範囲外は黒になります。
          </Text>
        </Group>
      </Stack>

      <Stack gap="xs">
        <Title order={5}>プレビュー</Title>
        <Text size="xs" c="dimmed">
          曲の音源の再生に合わせて動きます。照明は描きません。
        </Text>
        {isLyric ? (
          <Group grow gap="xs" align="flex-start" wrap="nowrap">
            <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
              <Text size="xs" c="dimmed">左画面（動画の左半分）</Text>
              <ScreenCanvas draw={(ctx) => drawLyricScreen(ctx, "lyricA", frame())} />
            </Stack>
            <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
              <Text size="xs" c="dimmed">右画面（動画の右半分）</Text>
              <ScreenCanvas draw={(ctx) => drawLyricScreen(ctx, "lyricB", frame())} />
            </Stack>
          </Group>
        ) : (
          <div style={{ maxWidth: 640 }}>
            <ScreenCanvas draw={(ctx) => drawMotionScreen(ctx, frame())} />
          </div>
        )}
      </Stack>
    </Stack>
  );
}

function LyricWarnings({ project, version }: { project: Project; version: LyricVersion }) {
  // いまの歌詞とタイミングのハッシュ。確定値がなければ null
  const [hash, setHash] = useState<string | null | undefined>(undefined);
  const { lyrics, timings } = project;
  useEffect(() => {
    let cancelled = false;
    const scene = sceneOf(project);
    const compute = scene ? sceneHash(scene) : Promise.resolve(null);
    compute.then((h) => !cancelled && setHash(h));
    return () => {
      cancelled = true;
    };
  }, [lyrics, timings, project.chorusSections, project.alignment]);

  const reasons = hash === undefined ? [] : lyricMismatches(version, { audioSha256: project.audio?.sha256 ?? null, sceneHash: hash });
  const wrongSize = version.width !== LYRIC_SIZE[0] || version.height !== LYRIC_SIZE[1];
  return (
    <>
      {reasons.map((reason) => (
        <Text key={reason} size="xs" c="yellow">
          {reason}
        </Text>
      ))}
      {wrongSize && (
        <Text size="xs" c="yellow">
          大きさが {LYRIC_SIZE.join("×")} ではありません（この動画は {version.width}×{version.height}）。ライブの 2 画面に合わない映りになります
        </Text>
      )}
    </>
  );
}
