// タイムラインの左に出す、プレビュー。リリックビデオ（左）・（右）を横に並べ、その下の左にモデルビデオ、右にライトのシミュレーションを出す。
// 照明は編集中の内容を使い、映像は本番で使うバージョンと開始オフセットで曲の音源に合わせて動かす

import { SimpleGrid, Stack } from "@mantine/core";
import type { RefObject } from "react";
import { useEngine } from "../playback/engine";
import { LightingPreview } from "../lighting/LightingPreview";
import { stageAt } from "../lighting/stage";
import type { Tracks } from "../lighting/track";
import { api } from "../shared/api";
import { useSongLiveId } from "../shared/songLive";
import { drawLyricScreen, drawMotionScreen } from "../stage/draw";
import { ScreenCanvas } from "../stage/ScreenCanvas";
import type { SongVideos } from "../video/useSongVideos";
import { useSyncedVideo } from "../video/useSyncedVideo";

const LIGHTING_SCREENS_W = 640;

export function LightingScreens({
  songId,
  videos,
  tracks,
  audioRef,
}: {
  songId: string;
  videos: SongVideos;
  tracks: Tracks;
  audioRef: RefObject<HTMLAudioElement | null>;
}) {
  const liveId = useSongLiveId();
  const { lyricBrightness } = useEngine().settings;
  const { item, lyric, motion } = videos;
  const urlOf = (version: { id: string } | undefined) => (version ? api.versionVideoUrl(liveId, songId, version.id) : null);
  const lyricFrame = useSyncedVideo(urlOf(lyric), audioRef, (item?.lyricOffsetMs ?? 0) / 1000);
  const motionFrame = useSyncedVideo(urlOf(motion), audioRef, (item?.motionOffsetMs ?? 0) / 1000);
  const stage = () => stageAt(tracks, audioRef.current?.currentTime ?? 0);

  return (
    <Stack gap={4} w={LIGHTING_SCREENS_W} style={{ flexShrink: 0 }}>
      <SimpleGrid cols={2} spacing={4}>
        {(["lyricA", "lyricB"] as const).map((side) => (
          <ScreenCanvas key={side} draw={(ctx) => drawLyricScreen(ctx, side, lyricFrame(), { stage: stage(), brightness: lyricBrightness })} />
        ))}
      </SimpleGrid>
      <SimpleGrid cols={2} spacing={4} style={{ alignItems: "start" }}>
        {/* 照明入りの映像には、ムービングLEDがもう入っているので描かない */}
        <ScreenCanvas draw={(ctx) => drawMotionScreen(ctx, motionFrame(), motion?.lit ? undefined : stage().movingLed)} />
        <LightingPreview tracks={tracks} audioRef={audioRef} />
      </SimpleGrid>
    </Stack>
  );
}
