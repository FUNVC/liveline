// ライブ全体を 1 本につないだタイムライン。曲を順に並べ、歌詞のフレーズと選んだ照明の演出を出す。
// 枠（ズーム・目盛り・拍の線・プレビュー）は曲ページのタイムラインと共通。編集はできない

import { LIGHT_GROUPS } from "@liveline/shared";
import { useMemo, type ReactNode } from "react";
import { LABEL_H, LaneLabel, ROW_H } from "../editor/SourceLanes";
import { TimelineFrame, useTimelineView } from "../editor/TimelineFrame";
import { cellSpanSec, lightingBlocks } from "../lighting/editing";
import { BeatLines, LightingBlockBox, LIGHTING_LANE_H } from "../lighting/LightingLane";
import { RIG } from "../lighting/rig";
import { sameEffectFor } from "../lighting/track";
import { formatTime } from "../shared/format";
import { RULER_H } from "../timing/ruler";
import { engine } from "./engine";
import type { SongData } from "./songData";
import type { Plan } from "./timeline";

const SONG_H = 20;
const LYRICS_LABEL_TOP = RULER_H + SONG_H;
const LYRICS_TOP = LYRICS_LABEL_TOP + LABEL_H;
const LIGHTING_TOP = LYRICS_TOP + ROW_H;
const TOTAL_H = LIGHTING_TOP + LIGHT_GROUPS.length * LIGHTING_LANE_H;

export function LiveTimeline({
  plan,
  data,
  leading,
  preview,
  audioOutput,
  onSeek,
}: {
  plan: Plan;
  data: ReadonlyMap<string, SongData>;
  leading: ReactNode;
  preview: ReactNode;
  audioOutput: ReactNode;
  // 目盛りをクリックしたときの、ライブの位置（秒）
  onSeek: (sec: number) => void;
}) {
  const view = useTimelineView(10);
  const { pxPerMs, visibleFrom, visibleTo } = view;
  const segments = useMemo(() => plan.songs.map(({ startSec, durationSec }) => ({ startSec, durationSec })), [plan]);

  return (
    <TimelineFrame
      view={view}
      totalSec={plan.totalSec}
      segments={segments}
      position={() => engine.position()}
      playing={() => engine.getSnapshot().session.status === "playing"}
      onSeek={onSeek}
      leading={leading}
      preview={preview}
      audioOutput={audioOutput}
      hasBeats={[...data.values()].some((d) => d.lighting)}
      bodyHeight={TOTAL_H - RULER_H}
    >
      <LaneLabel top={LYRICS_LABEL_TOP} label="歌詞（確定値）" />
      {LIGHT_GROUPS.map((group, i) => (
        <LaneLabel key={group} top={LIGHTING_TOP + i * LIGHTING_LANE_H} label={RIG[group].label} />
      ))}
      {plan.songs.map((song, index) => {
        const songStartMs = song.startSec * 1000;
        const songEndMs = songStartMs + song.durationSec * 1000;
        if (songEndMs < visibleFrom || songStartMs > visibleTo) return null;
        const { phrases, lighting } = data.get(song.itemId)!;
        return (
          <div key={song.itemId}>
            <div
              title={`${song.name}  ${formatTime(song.durationSec * 1000)}`}
              style={{
                position: "absolute",
                top: RULER_H,
                height: SONG_H - 2,
                left: songStartMs * pxPerMs,
                width: song.durationSec * view.zoom,
                boxSizing: "border-box",
                background: index % 2 === 0 ? "#364fc7" : "#1864ab",
                color: "#fff",
                fontSize: 12,
                lineHeight: `${SONG_H - 2}px`,
                paddingLeft: 6,
                overflow: "hidden",
                whiteSpace: "nowrap",
              }}
            >
              {index + 1}. {song.name}
            </div>
            {phrases.map((p, i) => {
              const startMs = songStartMs + p.startMs;
              const endMs = songStartMs + p.endMs;
              if (endMs < visibleFrom || startMs > visibleTo) return null;
              return (
                <div
                  key={i}
                  title={`${p.text}  ${formatTime(p.startMs)}〜${formatTime(p.endMs)}`}
                  style={{
                    position: "absolute",
                    top: LYRICS_TOP,
                    height: ROW_H - 2,
                    left: startMs * pxPerMs,
                    width: Math.max(2, (endMs - startMs) * pxPerMs),
                    boxSizing: "border-box",
                    background: "#cfe3ff",
                    color: "#1a1b1e",
                    opacity: p.sung ? 1 : 0.4,
                    border: "1px solid #555",
                    fontSize: 12,
                    lineHeight: `${ROW_H - 4}px`,
                    overflow: "hidden",
                    whiteSpace: "nowrap",
                  }}
                >
                  {p.text}
                </div>
              );
            })}
            {lighting &&
              LIGHT_GROUPS.map((group, i) =>
                lightingBlocks(lighting.lanes[group], sameEffectFor(group)).map((block) => {
                  const startMs = songStartMs + cellSpanSec(lighting.beats, block.from)[0] * 1000;
                  const endMs = songStartMs + cellSpanSec(lighting.beats, block.to)[1] * 1000;
                  if (endMs < visibleFrom || startMs > visibleTo) return null;
                  return (
                    <LightingBlockBox
                      key={`${group}-${block.from}`}
                      effect={block.effect}
                      startMs={startMs}
                      endMs={endMs}
                      pxPerMs={pxPerMs}
                      top={LIGHTING_TOP + i * LIGHTING_LANE_H + LABEL_H}
                    />
                  );
                }),
              )}
            {view.showBeats && <BeatLines data={lighting} offsetMs={songStartMs} height={TOTAL_H} pxPerMs={pxPerMs} visibleFrom={visibleFrom} visibleTo={visibleTo} />}
          </div>
        );
      })}
    </TimelineFrame>
  );
}
