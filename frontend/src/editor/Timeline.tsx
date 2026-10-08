import { ActionIcon, Button, Checkbox, Group, Text } from "@mantine/core";
import { IconMinus, IconPlayerPlay, IconPlus } from "@tabler/icons-react";
import { useEffect, useMemo, useRef, useState, type MouseEvent, type RefObject } from "react";
import { api, type Project } from "../shared/api";
import { CommitNumber } from "../shared/CommitNumber";
import { moveRange, neighborBounds, rangeSpan, resizeRange, snap, units, type CharRange } from "../timing/edit";
import { formatTime } from "../shared/format";
import { addChorus, applyAlignment, mergeChorus, removeChorusAt, type Lyrics, type Timing } from "../shared/model";
import { notifyError } from "../shared/notify";
import { loadPeaks } from "../timing/peaks";
import { LIGHT_GROUPS } from "@liveline/shared";
import { BeatLines, LIGHTING_LANE_H, LightingLane } from "../lighting/LightingLane";
import type { LightingDraft } from "../lighting/useLightingDraft";
import { LABEL_H, LaneLabel, LaneToggles, lanesHeight, ROW_H, SourceLanes } from "./SourceLanes";
import { sourceGroups, type VoiceView } from "../timing/laneData";
import { CANVAS_H, drawWaveform } from "../timing/waveform";
import { useSongLiveId } from "../shared/songLive";
import type { SongVideos } from "../video/useSongVideos";
import { SongLightingScreens } from "./LightingScreens";

const CHORUS_H = 14;
// 確定値の 3 段（見出しの下）
const CONFIRMED_TOP = CANVAS_H + CHORUS_H;
const ROWS = [
  { level: "phrase", top: CONFIRMED_TOP + LABEL_H, color: "#cfe3ff" },
  { level: "word", top: CONFIRMED_TOP + LABEL_H + ROW_H, color: "#d6f0d0" },
  { level: "char", top: CONFIRMED_TOP + LABEL_H + ROW_H * 2, color: "#fbe6c2" },
] as const;
// 歌声、見本タップ、TextAlive の段は、確定値の下に並べる
const SOURCES_TOP = CONFIRMED_TOP + LABEL_H + ROW_H * 3;

// サビの帯で、この距離(px)未満の動きはクリック（削除）として扱う
const CLICK_PX = 3;
// 端をつかんで伸縮できる幅(px)
const EDGE_PX = 6;
// この距離(px)以内なら隣の境界・再生位置に吸着する
const SNAP_PX = 8;
const MIN_ZOOM = 10;
const MAX_ZOOM = 800;
// コマ送りの 1 コマ（30fps）
const FRAME_MS = 1000 / 30;

const EMPTY_LYRICS: Lyrics = { phrases: [] };
const EMPTY_TIMINGS: Timing[] = [];

type Block = { level: (typeof ROWS)[number]["level"]; range: CharRange; text: string; sung: boolean };

const sameRange = (a: CharRange, b: CharRange) => a.from === b.from && a.to === b.to;
const within = (inner: CharRange, outer: CharRange) => inner.from >= outer.from && inner.to <= outer.to;

type Drag =
  | { kind: "move" }
  | { kind: "resize"; edge: "start" | "end" };

export function Timeline({
  project,
  update,
  playFrom,
  audioRef,
  selection,
  onSelect,
  voice,
  lighting,
  editingLighting,
  videos,
}: {
  project: Project;
  update: (patch: Partial<Project>) => void;
  playFrom: (sec: number) => void;
  audioRef: RefObject<HTMLAudioElement | null>;
  selection: CharRange | null;
  onSelect: (range: CharRange) => void;
  voice: VoiceView | null;
  // 曲の照明。行と拍の線を出す
  lighting: LightingDraft;
  // 照明の行をなぞって編集できるか。照明タブのときだけ
  editingLighting: boolean;
  // プレビューの映像（本番で使うバージョンと開始オフセット）
  videos: SongVideos;
}) {
  // 歌詞がなくても、照明は作れる。そのときは、歌詞の段は空にする。
  // 歌詞があってもタイミングがまだ（見本タップを打つ前）なら、ブロックの位置が決まらないので同様に空にする
  const lyrics = project.timings ? (project.lyrics ?? EMPTY_LYRICS) : EMPTY_LYRICS;
  const confirmed = project.timings?.confirmed ?? EMPTY_TIMINGS;
  const durationMs = project.audio!.durationMs;

  const liveId = useSongLiveId();
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const [peaks, setPeaks] = useState<Float32Array | null>(null);
  const [zoom, setZoom] = useState(100); // 1 秒あたりの px
  const [scrollLeft, setScrollLeft] = useState(0);
  const [viewWidth, setViewWidth] = useState(800);
  const [draft, setDraft] = useState<Timing[] | null>(null);
  const [chorusDraft, setChorusDraft] = useState<[number, number] | null>(null);

  const timings = draft ?? confirmed;
  const pxPerMs = zoom / 1000;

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

  const phraseUnits = useMemo(() => units(lyrics), [lyrics]);
  const blocks = useMemo<Block[]>(() => {
    const list: Block[] = [];
    phraseUnits.forEach((p, pi) => {
      const sung = lyrics.phrases[pi].sung;
      const text = (r: CharRange) =>
        lyrics.phrases[pi].words.flatMap((w) => w.chars).slice(r.from - p.range.from, r.to - p.range.from).join("");
      list.push({ level: "phrase", range: p.range, text: text(p.range), sung });
      p.words.forEach((w) => {
        list.push({ level: "word", range: w, text: text(w), sung });
        for (let i = w.from; i < w.to; i++) list.push({ level: "char", range: { from: i, to: i + 1 }, text: text({ from: i, to: i + 1 }), sung });
      });
    });
    return list;
  }, [phraseUnits, lyrics]);

  const groups = useMemo(
    () => sourceGroups(project, voice),
    [project.lyrics, project.timings, project.alignment, project.taps, voice],
  );
  // 打った値は、補正前として「補正・確定」の表で見られるので、段は最初は隠す
  const [hidden, setHidden] = useState<Set<string>>(new Set(["taps"]));
  const shownGroups = groups.filter((g) => !hidden.has(g.id));
  const [showBeats, setShowBeats] = useState(true);
  const [showPreview, setShowPreview] = useState(false);
  const lightingTop = SOURCES_TOP + lanesHeight(shownGroups);
  const totalH = lightingTop + (lighting.data ? LIGHT_GROUPS.length * LIGHTING_LANE_H : 0);

  const chorus = useMemo(
    () =>
      mergeChorus(project.chorusSections ?? []).map((c) => ({
        startMs: applyAlignment(project.alignment, c.startMs),
        endMs: applyAlignment(project.alignment, c.endMs),
      })),
    [project.chorusSections, project.alignment],
  );

  useEffect(() => {
    if (canvasRef.current) drawWaveform(canvasRef.current, peaks, zoom, scrollLeft, viewWidth);
  }, [peaks, zoom, scrollLeft, viewWidth]);

  const selectionSpan = selection ? rangeSpan(timings, selection) : null;
  // 一覧などから選択が変わったとき、選択範囲が見える位置までスクロールする
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || !selectionSpan) return;
    const x = selectionSpan[0] * pxPerMs;
    if (x < scroller.scrollLeft || x > scroller.scrollLeft + scroller.clientWidth - 80) {
      scroller.scrollLeft = Math.max(0, x - 120);
    }
  }, [selection]);

  // 再生位置の線、再生中の追従スクロール
  useEffect(() => {
    let id = 0;
    const tick = () => {
      const audio = audioRef.current;
      const scroller = scrollRef.current;
      if (audio && scroller && playheadRef.current) {
        const x = audio.currentTime * zoom;
        playheadRef.current.style.transform = `translateX(${x}px)`;
        if (!audio.paused) {
          if (x < scroller.scrollLeft || x > scroller.scrollLeft + scroller.clientWidth - 40) {
            scroller.scrollLeft = Math.max(0, x - 40);
          }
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

  const seek = (e: MouseEvent<HTMLElement>) => {
    const audio = audioRef.current;
    if (!audio) return;
    // canvas は sticky で表示領域の左端に固定されているので、スクロール量を足して時間軸上の位置に直す
    const left = e.currentTarget.getBoundingClientRect().left;
    audio.currentTime = Math.max(0, (e.clientX - left + scrollLeft) / zoom);
  };

  // サビの帯: ドラッグで区間を足し、クリックでその区間を消す
  const dragChorus = (e: MouseEvent<HTMLElement>) => {
    e.preventDefault();
    const left = e.currentTarget.getBoundingClientRect().left;
    const toMs = (clientX: number) => Math.min(Math.max((clientX - left) / pxPerMs, 0), durationMs);
    const startX = e.clientX;
    const startMs = toMs(startX);
    const range = (clientX: number): [number, number] => {
      const ms = toMs(clientX);
      return [Math.min(startMs, ms), Math.max(startMs, ms)];
    };
    const sections = project.chorusSections ?? [];
    const onMove = (m: globalThis.MouseEvent) => setChorusDraft(range(m.clientX));
    const onUp = (m: globalThis.MouseEvent) => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setChorusDraft(null);
      if (Math.abs(m.clientX - startX) < CLICK_PX) {
        update({ chorusSections: removeChorusAt(sections, project.alignment, startMs) });
      } else {
        const [from, to] = range(m.clientX);
        update({ chorusSections: addChorus(sections, project.alignment, from, to) });
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const commit = (next: Timing[]) => update({ timings: { ...project.timings!, confirmed: next } });

  // ブロックのつかみ方（本体 / 左端 / 右端）で移動か伸縮かを決めてドラッグを始める
  const startDrag = (e: MouseEvent<HTMLElement>, block: Block, drag: Drag) => {
    e.preventDefault();
    e.stopPropagation();
    const target =
      e.shiftKey && selection
        ? { from: Math.min(selection.from, block.range.from), to: Math.max(selection.to, block.range.to) }
        : selection && drag.kind === "move" && within(block.range, selection)
          ? selection
          : block.range;
    onSelect(target);
    if (e.shiftKey) return;

    const base = confirmed;
    const startX = e.clientX;
    const [startMs, endMs] = rangeSpan(base, target);
    const nowMs = (audioRef.current?.currentTime ?? 0) * 1000;
    // 隣の境界、再生位置のほか、歌声の立ち上がりにも吸着する
    const points = [...neighborBounds(base, target), nowMs, ...(voice?.vocal.onsets.map(([ms]) => ms) ?? [])];
    const threshold = SNAP_PX / pxPerMs;
    let result: Timing[] | null = null;

    const onMove = (m: globalThis.MouseEvent) => {
      const deltaMs = (m.clientX - startX) / pxPerMs;
      if (drag.kind === "move") {
        // 開始・終了どちらかが吸着すれば、その分だけ動きをずらす
        const a = snap(startMs + deltaMs, points, threshold) - (startMs + deltaMs);
        const b = snap(endMs + deltaMs, points, threshold) - (endMs + deltaMs);
        const adjust = Math.abs(a) <= Math.abs(b) && a !== 0 ? a : b;
        result = moveRange(base, target, deltaMs + adjust);
      } else {
        const edgeMs = (drag.edge === "start" ? startMs : endMs) + deltaMs;
        result = resizeRange(base, target, drag.edge, snap(edgeMs, points, threshold));
      }
      setDraft(result);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setDraft(null);
      if (result) commit(result);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const visibleFrom = scrollLeft / pxPerMs - 1000;
  const visibleTo = (scrollLeft + viewWidth) / pxPerMs + 1000;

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
        {lighting.data && <Checkbox size="xs" label="拍の線" checked={showBeats} onChange={(e) => setShowBeats(e.currentTarget.checked)} />}
        {lighting.tracks && <Checkbox size="xs" label="プレビュー" checked={showPreview} onChange={(e) => setShowPreview(e.currentTarget.checked)} />}
        {selection && selectionSpan && (
          <>
            <CommitNumber
              label="開始"
              suffix=" ms"
              width={120}
              value={selectionSpan[0]}
              onCommit={(ms) => commit(resizeRange(confirmed, selection, "start", ms))}
            />
            <CommitNumber
              label="終了"
              suffix=" ms"
              width={120}
              value={selectionSpan[1]}
              onCommit={(ms) => commit(resizeRange(confirmed, selection, "end", ms))}
            />
            <Button size="xs" variant="light" leftSection={<IconPlayerPlay size={14} />} onClick={() => playFrom(selectionSpan[0] / 1000 - 1)}>
              選択の手前から再生
            </Button>
          </>
        )}
        <Text size="xs" c="dimmed" ml="auto">
          ドラッグで移動 / 両端で伸縮 / Shift+クリックで範囲選択 / ←→ で移動（Shift でコマ送り） / ピンクの帯: ドラッグでサビを追加、クリックで削除
        </Text>
      </Group>
      <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
      {showPreview && lighting.tracks && <SongLightingScreens songId={project.id} videos={videos} tracks={lighting.tracks} audioRef={audioRef} />}
      <div
        ref={scrollRef}
        onScroll={(e) => setScrollLeft(e.currentTarget.scrollLeft)}
        style={{ flex: 1, minWidth: 0, overflowX: "auto", border: "1px solid var(--mantine-color-dark-4)", position: "relative" }}
      >
        <div style={{ width: durationMs * pxPerMs, height: totalH, position: "relative" }}>
          <canvas
            ref={canvasRef}
            onClick={seek}
            style={{ position: "sticky", left: 0, display: "block", width: viewWidth, height: CANVAS_H, cursor: "pointer" }}
          />
          <div
            onMouseDown={dragChorus}
            title="ドラッグでサビを追加 / サビをクリックで削除"
            style={{ position: "absolute", top: CANVAS_H, height: CHORUS_H, left: 0, right: 0, cursor: "crosshair" }}
          >
            {chorus.map((c, i) => (
              <div
                key={i}
                style={{
                  position: "absolute",
                  top: 0,
                  height: CHORUS_H,
                  left: c.startMs * pxPerMs,
                  width: (c.endMs - c.startMs) * pxPerMs,
                  background: "#e64980",
                }}
              />
            ))}
            {chorusDraft && (
              <div
                style={{
                  position: "absolute",
                  top: 0,
                  height: CHORUS_H,
                  left: chorusDraft[0] * pxPerMs,
                  width: (chorusDraft[1] - chorusDraft[0]) * pxPerMs,
                  background: "#e64980",
                  opacity: 0.5,
                }}
              />
            )}
          </div>
          <LaneLabel top={CONFIRMED_TOP} label="確定値（編集・映像・出力に使う値）" />
          {blocks.map((b) => {
            const [start, end] = rangeSpan(timings, b.range);
            if (end < visibleFrom || start > visibleTo) return null;
            const row = ROWS.find((r) => r.level === b.level)!;
            const selected = selection && sameRange(selection, b.range);
            const inSelection = selection && within(b.range, selection);
            const width = Math.max(2, (end - start) * pxPerMs);
            return (
              <div
                key={`${b.level}-${b.range.from}-${b.range.to}`}
                onMouseDown={(e) => startDrag(e, b, { kind: "move" })}
                title={`${b.text}  ${formatTime(start)}〜${formatTime(end)}`}
                style={{
                  position: "absolute",
                  top: row.top,
                  height: ROW_H - 2,
                  left: start * pxPerMs,
                  width,
                  boxSizing: "border-box",
                  background: row.color,
                  color: "#1a1b1e",
                  opacity: b.sung ? 1 : 0.4,
                  border: selected ? "2px solid #d33" : inSelection ? "1px solid #d33" : "1px solid #555",
                  fontSize: 12,
                  lineHeight: `${ROW_H - 4}px`,
                  overflow: "hidden",
                  whiteSpace: "nowrap",
                  userSelect: "none",
                  cursor: "grab",
                }}
              >
                {(["start", "end"] as const).map((edge) => (
                  <span
                    key={edge}
                    onMouseDown={(e) => startDrag(e, b, { kind: "resize", edge })}
                    style={{
                      position: "absolute",
                      top: 0,
                      bottom: 0,
                      [edge === "start" ? "left" : "right"]: 0,
                      width: Math.min(EDGE_PX, width / 3),
                      cursor: "ew-resize",
                    }}
                  />
                ))}
                {b.text}
              </div>
            );
          })}
          <SourceLanes
            groups={shownGroups}
            top={SOURCES_TOP}
            pxPerMs={pxPerMs}
            visibleFrom={visibleFrom}
            visibleTo={visibleTo}
            onSelect={onSelect}
          />
          {LIGHT_GROUPS.map((group, i) => (
            <LightingLane
              key={group}
              draft={lighting}
              group={group}
              top={lightingTop + i * LIGHTING_LANE_H}
              pxPerMs={pxPerMs}
              visibleFrom={visibleFrom}
              visibleTo={visibleTo}
              editing={editingLighting}
            />
          ))}
          {showBeats && <BeatLines draft={lighting} height={totalH} pxPerMs={pxPerMs} visibleFrom={visibleFrom} visibleTo={visibleTo} />}
          <div
            ref={playheadRef}
            style={{ position: "absolute", top: 0, left: 0, width: 1, height: totalH, background: "#e22", pointerEvents: "none" }}
          />
        </div>
      </div>
      </div>
    </section>
  );
}
