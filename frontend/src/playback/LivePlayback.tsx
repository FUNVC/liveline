import { Alert, Stack, Text } from "@mantine/core";
import { useRef, useState } from "react";
import { LightingScreens } from "../editor/LightingScreens";
import { formatTime } from "../shared/format";
import { useAnimationFrame } from "../shared/useAnimationFrame";
import { AudioMeter } from "./AudioMeter";
import { engine, useEngine } from "./engine";
import { LiveTimeline } from "./LiveTimeline";
import { LiveTransport } from "./LiveTransport";
import { useSongData } from "./songData";
import { songIndexAt } from "./timeline";
import { useConfirm } from "./useConfirm";

// 再生位置にある曲の映像・照明を、曲ページと同じプレビューで出す。映像の動きは再生位置に合わせる
function LivePreview({ data }: { data: ReturnType<typeof useSongData> }) {
  const { plan } = useEngine();
  const clock = useRef({ currentTime: 0, paused: true, playbackRate: 1 });
  const [index, setIndex] = useState(() => songIndexAt(plan.songs, engine.position()));

  useAnimationFrame(() => {
    const pos = engine.position();
    const i = songIndexAt(plan.songs, pos);
    setIndex(i);
    clock.current.currentTime = pos - plan.songs[i].startSec;
    clock.current.paused = engine.getSnapshot().session.status !== "playing";
  });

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

// エラーで止まったことと、事前チェックの結果
function PlaybackAlerts() {
  const { session, preflight } = useEngine();
  return (
    <Stack gap="xs">
      {session.status === "fatal" && (
        <Alert color="red" title="再生を止めました">
          {session.fatalReason}。原因を解消したら、確認して「再開」を押してください（自動では再開しません）。
        </Alert>
      )}
      {preflight &&
        (preflight.problems.length === 0 ? (
          <Alert color="green">音源と、選んだ素材はすべて読み込めます。</Alert>
        ) : (
          <Alert color="red" title="素材に問題があります">
            {preflight.problems.map((p) => (
              <Text key={`${p.itemId}-${p.asset}`} size="sm">
                {p.songName} の{p.asset}: {p.reason}
              </Text>
            ))}
          </Alert>
        ))}
    </Stack>
  );
}

// セットリストタブの再生。ライブ全体のタイムラインに、再生の操作・プレビュー・音声出力のレベルを載せる
export function LivePlayback() {
  const { live, plan } = useEngine();
  const data = useSongData(live?.id ?? null, plan);
  const { confirm, element } = useConfirm();

  if (!live || plan.songs.length === 0) return null;

  // 目盛りのクリックで、再生中の曲の中を移動する。別の曲へは移れない
  const seek = (sec: number) => {
    const { plan, session } = engine.getSnapshot();
    if (session.status !== "playing" && session.status !== "paused") return;
    const index = songIndexAt(plan.songs, engine.position());
    const song = plan.songs[index];
    if (sec < song.startSec || sec >= song.startSec + song.durationSec) return;
    const run = () => void engine.seek(sec, index);
    if (session.status === "playing") confirm(`「${song.name}」の ${formatTime((sec - song.startSec) * 1000)} へ移動します。`, run);
    else run();
  };

  return (
    <Stack gap="sm">
      {element}
      <LiveTimeline plan={plan} data={data} leading={<LiveTransport />} preview={<LivePreview data={data} />} audioOutput={<AudioMeter />} onSeek={seek} />
      <PlaybackAlerts />
    </Stack>
  );
}
