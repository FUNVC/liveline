import { ActionIcon, Group, Text } from "@mantine/core";
import { IconMinus, IconPlus } from "@tabler/icons-react";
import { useEffect, useMemo, useRef, useState, type MouseEvent, type RefObject } from "react";
import { api, type Project } from "../shared/api";
import { sourceGroups, type VoiceView } from "../timing/laneData";
import { notifyError } from "../shared/notify";
import { loadPeaks } from "../timing/peaks";
import { LaneToggles, lanesHeight, SourceLanes } from "./SourceLanes";
import { CANVAS_H, drawWaveform } from "../timing/waveform";
import { useSongLiveId } from "../shared/songLive";

const MIN_ZOOM = 10;
const MAX_ZOOM = 800;
// コマ送りの 1 コマ（30fps）
const FRAME_MS = 1000 / 30;

// 確定値がまだない歌詞（テキストで取り込んで、見本タップから確定値を作る前）で使う簡易なタイムライン。
// 波形のクリックで再生位置を動かし、見本タップと歌声の確認の結果を段ごとに見られる
export function TapTimeline({
  project,
  audioRef,
  voice,
}: {
  project: Project;
  audioRef: RefObject<HTMLAudioElement | null>;
  voice: VoiceView | null;
}) {
  const liveId = useSongLiveId();
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const [peaks, setPeaks] = useState<Float32Array | null>(null);
  const [zoom, setZoom] = useState(100); // 1 秒あたりの px
  const [scrollLeft, setScrollLeft] = useState(0);
  const [viewWidth, setViewWidth] = useState(800);

  const groups = useMemo(() => sourceGroups(project, voice), [project.lyrics, project.taps, voice]);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const shownGroups = groups.filter((g) => !hidden.has(g.id));

  useEffect(() => {
    let cancelled = false;
    loadPeaks(api.audioUrl(liveId, project.id))
      .then((p) => !cancelled && setPeaks(p))
      .catch(notifyError);
    return () => {
      cancelled = true;
    };
  }, [liveId, project.id]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setViewWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (canvasRef.current) drawWaveform(canvasRef.current, peaks, zoom, scrollLeft, viewWidth);
  }, [peaks, zoom, scrollLeft, viewWidth]);

  // 再生位置の線と、再生中の追従スクロール
  useEffect(() => {
    let id = 0;
    const tick = () => {
      const audio = audioRef.current;
      const scroller = scrollRef.current;
      if (audio && scroller && playheadRef.current) {
        const x = audio.currentTime * zoom;
        playheadRef.current.style.transform = `translateX(${x}px)`;
        if (!audio.paused && (x < scroller.scrollLeft || x > scroller.scrollLeft + scroller.clientWidth - 40)) {
          scroller.scrollLeft = Math.max(0, x - 40);
        }
      }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [audioRef, zoom]);

  // ←/→ で 0.1 秒、Shift を押しながらで 1 コマ（1/30 秒）移動する
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (["INPUT", "SELECT", "TEXTAREA", "AUDIO"].includes(target.tagName)) return;
      const audio = audioRef.current;
      if (!audio || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
      e.preventDefault();
      const step = e.shiftKey ? FRAME_MS : 100;
      audio.currentTime = Math.max(0, audio.currentTime + ((e.key === "ArrowRight" ? 1 : -1) * step) / 1000);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [audioRef]);

  const totalH = CANVAS_H + lanesHeight(shownGroups);

  const seek = (e: MouseEvent<HTMLElement>) => {
    const audio = audioRef.current;
    if (!audio) return;
    // canvas は sticky で表示領域の左端に固定されているので、スクロール量を足して時間軸上の位置に直す
    const left = e.currentTarget.getBoundingClientRect().left;
    audio.currentTime = Math.max(0, (e.clientX - left + scrollLeft) / zoom);
  };

  return (
    <section style={{ padding: "0 16px" }}>
      <Group gap="sm" py={6}>
        <ActionIcon variant="light" onClick={() => setZoom((z) => Math.max(MIN_ZOOM, Math.round(z / 1.5)))}>
          <IconMinus size={16} />
        </ActionIcon>
        <ActionIcon variant="light" onClick={() => setZoom((z) => Math.min(MAX_ZOOM, Math.round(z * 1.5)))}>
          <IconPlus size={16} />
        </ActionIcon>
        <LaneToggles
          groups={groups}
          hidden={hidden}
          onToggle={(id) =>
            setHidden((h) => {
              const next = new Set(h);
              if (!next.delete(id)) next.add(id);
              return next;
            })
          }
        />
        <Text size="xs" c="dimmed" ml="auto">
          波形をクリックで再生位置を移動 / ←→ で移動（Shift でコマ送り）
        </Text>
      </Group>
      <div
        ref={scrollRef}
        onScroll={(e) => setScrollLeft(e.currentTarget.scrollLeft)}
        style={{ overflowX: "auto", border: "1px solid var(--mantine-color-dark-4)", position: "relative" }}
      >
        <div style={{ width: project.audio!.durationMs * (zoom / 1000), height: totalH, position: "relative" }}>
          <canvas
            ref={canvasRef}
            onClick={seek}
            style={{ position: "sticky", left: 0, display: "block", width: viewWidth, height: CANVAS_H, cursor: "pointer" }}
          />
          <SourceLanes
            groups={shownGroups}
            top={CANVAS_H}
            pxPerMs={zoom / 1000}
            visibleFrom={scrollLeft / (zoom / 1000) - 1000}
            visibleTo={(scrollLeft + viewWidth) / (zoom / 1000) + 1000}
          />
          <div
            ref={playheadRef}
            style={{ position: "absolute", top: 0, left: 0, width: 1, height: totalH, background: "#e22", pointerEvents: "none" }}
          />
        </div>
      </div>
    </section>
  );
}
