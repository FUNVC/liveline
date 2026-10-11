// タイムラインの左に出す、プレビュー。リリックビデオ（左）・（右）を横に並べ、その下の左にモデルビデオ、右にライトのシミュレーションを出す。
// 照明は編集中の内容を使い、映像は本番で使うバージョンと開始オフセットで曲の音源に合わせて動かす

import { SimpleGrid, Stack } from "@mantine/core";
import { useState, type RefObject } from "react";
import { useEngine } from "../playback/engine";
import type { Look } from "../playback/transition";
import { LightingPreview } from "../lighting/LightingPreview";
import { stageAt } from "../lighting/stage";
import type { Tracks } from "../lighting/track";
import { api } from "../shared/api";
import { useSongLiveId } from "../shared/songLive";
import { drawLyricScreen, drawMotionScreen } from "../stage/draw";
import { LookPainter } from "../stage/LookPainter";
import { ScreenCanvas } from "../stage/ScreenCanvas";
import type { SongVideos } from "../video/useSongVideos";
import { useSyncedVideo, type PlayClock } from "../video/useSyncedVideo";

const LIGHTING_SCREENS_W = 640;

type ScreensProps = {
  lyricUrl: string | null;
  motionUrl: string | null;
  lyricOffsetSec: number;
  motionOffsetSec: number;
  // 照明入りのモーション映像には、ムービングLEDがもう入っているので描かない
  motionLit: boolean;
  tracks: Tracks;
  clock: RefObject<PlayClock | null>;
  // ライブの再生画面で、出力と同じ見せ方（曲間のフェード・開始前と終了後の画像など）を重ねるときに渡す
  look?: (kind: "lyric" | "motion") => Look;
};

// 映像がない（url が null）ときは、画面に NO VIDEO を出す
export function LightingScreens({ lyricUrl, motionUrl, lyricOffsetSec, motionOffsetSec, motionLit, tracks, clock, look }: ScreensProps) {
  const { lyricBrightness, fixtures, lightingEnabled } = useEngine().settings;
  const lyricFrame = useSyncedVideo(lyricUrl, clock, lyricOffsetSec);
  const motionFrame = useSyncedVideo(motionUrl, clock, motionOffsetSec);
  const stage = () => stageAt(tracks, clock.current?.currentTime ?? 0, fixtures, lightingEnabled);
  const [painter] = useState(() => new LookPainter());
  const paint = (ctx: CanvasRenderingContext2D, screen: string, kind: "lyric" | "motion", drawSong: () => void) =>
    look ? painter.paint(ctx, screen, look(kind), drawSong) : drawSong();

  return (
    <Stack gap={4} w={LIGHTING_SCREENS_W} style={{ flexShrink: 0 }}>
      <SimpleGrid cols={2} spacing={4}>
        {(["lyricA", "lyricB"] as const).map((side) => (
          <ScreenCanvas key={side} draw={(ctx) => paint(ctx, side, "lyric", () => drawLyricScreen(ctx, side, lyricFrame(), { stage: stage(), brightness: lyricBrightness }))} />
        ))}
      </SimpleGrid>
      <SimpleGrid cols={2} spacing={4} style={{ alignItems: "start" }}>
        <ScreenCanvas draw={(ctx) => paint(ctx, "motion", "motion", () => drawMotionScreen(ctx, motionFrame(), motionLit ? undefined : stage().movingLed))} />
        <LightingPreview tracks={tracks} audioRef={clock} fixtures={fixtures} lightingEnabled={lightingEnabled} />
      </SimpleGrid>
    </Stack>
  );
}

// 曲ページ用。本番で使うバージョンと開始オフセットで、曲の音源に合わせて動かす
export function SongLightingScreens({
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
  const { item, lyric, motion } = videos;
  const urlOf = (version: { id: string } | undefined) => (version ? api.versionVideoUrl(liveId, songId, version.id) : null);
  return (
    <LightingScreens
      lyricUrl={urlOf(lyric)}
      motionUrl={urlOf(motion)}
      lyricOffsetSec={(item?.lyricOffsetMs ?? 0) / 1000}
      motionOffsetSec={(item?.motionOffsetMs ?? 0) / 1000}
      motionLit={!!motion?.lit}
      tracks={tracks}
      clock={audioRef}
    />
  );
}
