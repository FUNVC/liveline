import { Group, Stack, Switch } from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import { LightingScreens } from "../editor/LightingScreens";
import { AudioMeter } from "./AudioMeter";
import { engine, useEngine } from "./engine";
import { LiveTimeline } from "./LiveTimeline";
import { useSongData } from "./songData";
import { songIndexAt } from "./timeline";

// 再生位置にある曲の映像・照明を、曲ページと同じプレビューで出す。映像の動きは再生位置に合わせる
function LivePreview({ data }: { data: ReturnType<typeof useSongData> }) {
  const { plan } = useEngine();
  const clock = useRef({ currentTime: 0, paused: true, playbackRate: 1 });
  const [index, setIndex] = useState(() => songIndexAt(plan.songs, engine.position()));

  useEffect(() => {
    let id = 0;
    const tick = () => {
      const pos = engine.position();
      const i = songIndexAt(plan.songs, pos);
      setIndex(i);
      clock.current.currentTime = pos - plan.songs[i].startSec;
      clock.current.paused = engine.getSnapshot().session.status !== "playing";
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [plan]);

  const song = plan.songs[index];
  return (
    <LightingScreens
      lyricUrl={song.lyricUrl || null}
      motionUrl={song.motionUrl || null}
      lyricOffsetSec={song.lyricOffsetSec}
      motionOffsetSec={song.motionOffsetSec}
      motionLit={song.motionLit}
      tracks={data.get(song.itemId)!.tracks}
      clock={clock}
    />
  );
}

// ライブ全体のタイムラインと、プレビュー・音声出力のレベル。再生の操作は PlaybackControls にある
export function LivePlayback() {
  const { live, plan } = useEngine();
  const data = useSongData(live?.id ?? null, plan);
  const [preview, setPreview] = useState(false);

  if (!live || plan.songs.length === 0) return null;

  return (
    <Stack gap="xs">
      <LiveTimeline plan={plan} data={data} />
      <Switch size="xs" label="プレビューを表示する（映像のデコードが増えるので、本番中は切っておく）" checked={preview} onChange={(e) => setPreview(e.currentTarget.checked)} />
      <Group align="flex-start" gap="md">
        {preview && <LivePreview data={data} />}
        <AudioMeter />
      </Group>
    </Stack>
  );
}
