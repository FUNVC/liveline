// ライブ全体を 1 本につないだタイムライン。曲を順に並べ、歌詞のフレーズと選んだ照明の演出を出す。
// 見るだけで、編集やシークはしない（再生位置の移動は再生の操作で行う）

import { ActionIcon, Group } from "@mantine/core";
import { IconMinus, IconPlus } from "@tabler/icons-react";
import { LIGHT_GROUPS } from "@liveline/shared";
import { useEffect, useRef, useState } from "react";
import { LABEL_H, LaneLabel, ROW_H } from "../editor/SourceLanes";
import { beatEndSec, lightingBlocks } from "../lighting/editing";
import { effectLabel } from "../lighting/effects";
import { background, LIGHTING_LANE_H } from "../lighting/LightingLane";
import { RIG } from "../lighting/rig";
import { sameEffectFor } from "../lighting/track";
import { formatTime } from "../shared/format";
import { engine } from "./engine";
import type { SongData } from "./songData";
import type { Plan } from "./timeline";

const MIN_ZOOM = 2;
const MAX_ZOOM = 200;
const SONG_H = 20;
const LYRICS_TOP = SONG_H + LABEL_H;
const LIGHTING_TOP = LYRICS_TOP + ROW_H;
const TOTAL_H = LIGHTING_TOP + LIGHT_GROUPS.length * LIGHTING_LANE_H;

export function LiveTimeline({ plan, data }: { plan: Plan; data: ReadonlyMap<string, SongData> }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(10); // 1 秒あたりの px
  const [scrollLeft, setScrollLeft] = useState(0);
  const [viewWidth, setViewWidth] = useState(800);
  const pxPerMs = zoom / 1000;

  useEffect(() => {
    const el = scrollRef.current!;
    const observer = new ResizeObserver(() => setViewWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // 再生位置の線。再生中は、線が見える範囲から出たら追いかけてスクロールする
  useEffect(() => {
    let id = 0;
    const tick = () => {
      const scroller = scrollRef.current;
      if (scroller && playheadRef.current) {
        const x = engine.position() * zoom;
        playheadRef.current.style.transform = `translateX(${x}px)`;
        if (engine.getSnapshot().session.status === "playing" && (x < scroller.scrollLeft || x > scroller.scrollLeft + scroller.clientWidth - 40)) {
          scroller.scrollLeft = Math.max(0, x - 40);
        }
      }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [zoom]);

  const visibleFrom = scrollLeft / pxPerMs - 1000;
  const visibleTo = (scrollLeft + viewWidth) / pxPerMs + 1000;

  return (
    <div>
      <Group gap="sm" py={6}>
        <ActionIcon variant="light" onClick={() => setZoom((z) => Math.max(MIN_ZOOM, Math.round(z / 1.5)))}>
          <IconMinus size={16} />
        </ActionIcon>
        <ActionIcon variant="light" onClick={() => setZoom((z) => Math.min(MAX_ZOOM, Math.round(z * 1.5)))}>
          <IconPlus size={16} />
        </ActionIcon>
      </Group>
      <div
        ref={scrollRef}
        onScroll={(e) => setScrollLeft(e.currentTarget.scrollLeft)}
        style={{ overflowX: "auto", border: "1px solid var(--mantine-color-dark-4)", position: "relative" }}
      >
        <div style={{ width: plan.totalSec * zoom, height: TOTAL_H, position: "relative" }}>
          <LaneLabel top={LYRICS_TOP} label="歌詞（確定値）" />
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
                    top: 0,
                    height: SONG_H - 2,
                    left: songStartMs * pxPerMs,
                    width: song.durationSec * zoom,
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
                      const startMs = songStartMs + lighting.beats[block.from] * 1000;
                      const endMs = songStartMs + beatEndSec(lighting.beats, block.to) * 1000;
                      if (endMs < visibleFrom || startMs > visibleTo) return null;
                      return (
                        <div
                          key={`${group}-${block.from}`}
                          title={`${effectLabel(block.effect)}（速さ ${block.effect.speed}、明るさ ${block.effect.brightness}）`}
                          style={{
                            position: "absolute",
                            top: LIGHTING_TOP + i * LIGHTING_LANE_H + LABEL_H,
                            height: ROW_H - 2,
                            left: startMs * pxPerMs,
                            width: Math.max(2, (endMs - startMs) * pxPerMs),
                            boxSizing: "border-box",
                            background: background(block.effect),
                            border: "1px solid rgba(0, 0, 0, 0.4)",
                            fontSize: 11,
                            lineHeight: `${ROW_H - 4}px`,
                            color: "#fff",
                            textShadow: "0 0 2px #000",
                            paddingLeft: 3,
                            overflow: "hidden",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {effectLabel(block.effect)}
                        </div>
                      );
                    }),
                  )}
              </div>
            );
          })}
          <div ref={playheadRef} style={{ position: "absolute", top: 0, left: 0, width: 1, height: TOTAL_H, background: "#e22", pointerEvents: "none" }} />
        </div>
      </div>
    </div>
  );
}
