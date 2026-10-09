import { Alert, Stack, Text } from "@mantine/core";
import { useReducer, useRef } from "react";
import { LightingScreens } from "../editor/LightingScreens";
import { ErrorBoundary } from "../shared/ErrorBoundary";
import { formatTime } from "../shared/format";
import { useAnimationFrame } from "../shared/useAnimationFrame";
import { AudioMeter } from "./AudioMeter";
import { engine, useEngine } from "./engine";
import { LiveTimeline } from "./LiveTimeline";
import { LiveTransport } from "./LiveTransport";
import { useSongData } from "./songData";
import { nowEpochMs } from "./protocol";
import { songIndexAt } from "./timeline";
import { lookAt } from "./transition";
import { useConfirm } from "./useConfirm";

// 再生位置にある曲の映像・照明を、曲ページと同じプレビューで出す。映像の動きは再生位置に合わせる。
// 曲間のフェード・クロスフェード・開始前と終了後の画像は、出力と同じ規則（lookAt、補正 0）で重ねる
function LivePreview({ data }: { data: ReturnType<typeof useSongData> }) {
  const { plan } = useEngine();
  const clock = useRef({ currentTime: 0, paused: true, playbackRate: 1 });
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  // 曲の番号は state に持たず、描画のたびにいまの計画と位置から求める。計画が変わった直後に、古い番号で曲を引かないため
  const index = songIndexAt(plan.songs, engine.position());

  useAnimationFrame(() => {
    const pos = engine.position();
    if (songIndexAt(plan.songs, pos) !== index) rerender();
    // 描き直すまでは、描いている曲の位置のまま進める（別の曲の動画を、次の曲の位置へシークしないため）
    clock.current.currentTime = pos - plan.songs[index].startSec;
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
      look={(kind) => lookAt(engine.outputState(), kind, 0, nowEpochMs())}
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
      {/* タイムラインやプレビューの描画が落ちても、再生の操作（一時停止・停止）は残す */}
      <ErrorBoundary label="タイムライン" keep={<LiveTransport />}>
        <LiveTimeline
          plan={plan}
          data={data}
          leading={<LiveTransport />}
          preview={
            <ErrorBoundary label="プレビュー">
              <LivePreview data={data} />
            </ErrorBoundary>
          }
          audioOutput={<AudioMeter />}
          onSeek={seek}
        />
      </ErrorBoundary>
      <PlaybackAlerts />
    </Stack>
  );
}
