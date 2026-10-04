import { ActionIcon, Button, Checkbox, Group, Text } from "@mantine/core";
import { useEffect, useMemo, useRef, useState, type MouseEvent, type RefObject } from "react";
import { api, type Project } from "./api";
import { CommitNumber } from "./CommitNumber";
import { moveRange, neighborBounds, rangeSpan, resizeRange, snap, units, type CharRange } from "./edit";
import { formatTime } from "./format";
import { addChorus, applyAlignment, mergeChorus, removeChorusAt, type Timing } from "./model";
import { notifyError } from "./notify";
import { loadPeaks, PEAK_BUCKET_MS } from "./peaks";

const RULER_H = 18;
const WAVE_H = 80;
const CHORUS_H = 14;
const ROW_H = 28;
const CANVAS_H = RULER_H + WAVE_H;
const ROWS = [
  { level: "phrase", top: CANVAS_H + CHORUS_H, color: "#cfe3ff" },
  { level: "word", top: CANVAS_H + CHORUS_H + ROW_H, color: "#d6f0d0" },
  { level: "char", top: CANVAS_H + CHORUS_H + ROW_H * 2, color: "#fbe6c2" },
] as const;
// AI の候補。確定値と違う単語だけを、確定値の下の段に出す
const CANDIDATE_TOP = CANVAS_H + CHORUS_H + ROW_H * 3;
const TOTAL_H = CANDIDATE_TOP + ROW_H;
export const LOW_CONFIDENCE = 0.5;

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
}: {
  project: Project;
  update: (patch: Partial<Project>) => void;
  playFrom: (sec: number) => void;
  audioRef: RefObject<HTMLAudioElement | null>;
  selection: CharRange | null;
  onSelect: (range: CharRange) => void;
}) {
  const lyrics = project.lyrics!;
  const confirmed = project.timings!.confirmed;
  const durationMs = project.audio!.durationMs;

  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const [peaks, setPeaks] = useState<Float32Array | null>(null);
  const [zoom, setZoom] = useState(100); // 1 秒あたりの px
  const [scrollLeft, setScrollLeft] = useState(0);
  const [viewWidth, setViewWidth] = useState(800);
  const [draft, setDraft] = useState<Timing[] | null>(null);
  const [loop, setLoop] = useState(false);
  const [chorusDraft, setChorusDraft] = useState<[number, number] | null>(null);

  const timings = draft ?? confirmed;
  const pxPerMs = zoom / 1000;

  useEffect(() => {
    let cancelled = false;
    loadPeaks(api.audioUrl(project.id))
      .then((p) => !cancelled && setPeaks(p))
      .catch(notifyError);
    return () => {
      cancelled = true;
    };
  }, [project.id]);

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

  const candidate = project.timings!.candidate;
  const candidateBlocks = useMemo(() => {
    if (!candidate) return [];
    return phraseUnits.flatMap((p, pi) =>
      p.words.flatMap((range, wi) => {
        const [cs, ce] = rangeSpan(candidate, range);
        const [ts, te] = rangeSpan(timings, range);
        if (cs === ts && ce === te) return [];
        const key = `${pi}-${wi}`;
        const text = lyrics.phrases[pi].words[wi].chars.join("");
        return [{ key, range, text, startMs: cs, endMs: ce, confidence: project.ai?.confidence[key] }];
      }),
    );
  }, [candidate, timings, phraseUnits, lyrics, project.ai]);

  const chorus = useMemo(
    () =>
      mergeChorus(project.chorusSections ?? []).map((c) => ({
        startMs: applyAlignment(project.alignment, c.startMs),
        endMs: applyAlignment(project.alignment, c.endMs),
      })),
    [project.chorusSections, project.alignment],
  );

  // 波形と目盛り。キャンバスは表示幅だけ持ち、スクロール位置に合わせて描き直す
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = viewWidth * dpr;
    canvas.height = CANVAS_H * dpr;
    ctx.scale(dpr, dpr);
    ctx.fillStyle = "#1a1b1e";
    ctx.fillRect(0, 0, viewWidth, CANVAS_H);

    if (peaks) {
      ctx.fillStyle = "#748ffc";
      const mid = RULER_H + WAVE_H / 2;
      for (let x = 0; x < viewWidth; x++) {
        const from = Math.floor((scrollLeft + x) / pxPerMs / PEAK_BUCKET_MS);
        const to = Math.max(from + 1, Math.floor((scrollLeft + x + 1) / pxPerMs / PEAK_BUCKET_MS));
        let max = 0;
        for (let i = from; i < to && i < peaks.length; i++) max = Math.max(max, peaks[i]);
        const h = Math.max(1, max * WAVE_H);
        ctx.fillRect(x, mid - h / 2, 1, h);
      }
    }

    ctx.fillStyle = "#c1c2c5";
    ctx.strokeStyle = "#5c5f66";
    ctx.font = "10px sans-serif";
    // 目盛りの文字が詰まらない間隔（秒）を選ぶ
    const stepSec = [1, 2, 5, 10, 30, 60].find((s) => s * zoom >= 60) ?? 60;
    const firstSec = Math.floor(scrollLeft / zoom / stepSec) * stepSec;
    for (let sec = firstSec; sec * zoom < scrollLeft + viewWidth; sec += stepSec) {
      const x = sec * zoom - scrollLeft;
      ctx.beginPath();
      ctx.moveTo(x + 0.5, RULER_H - 5);
      ctx.lineTo(x + 0.5, RULER_H);
      ctx.stroke();
      ctx.fillText(formatTime(sec * 1000), x + 3, 11);
    }
  }, [peaks, zoom, scrollLeft, viewWidth, pxPerMs]);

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

  const loopStart = loop && selectionSpan ? selectionSpan[0] : null;
  const loopEnd = loop && selectionSpan ? selectionSpan[1] : null;

  // 再生位置の線、再生中の追従スクロール、選択範囲のリピート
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
          if (loopStart !== null && loopEnd !== null && audio.currentTime * 1000 >= loopEnd) {
            audio.currentTime = loopStart / 1000;
          }
        }
      }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [audioRef, zoom, loopStart, loopEnd]);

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
    const points = [...neighborBounds(base, target), nowMs];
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
          −
        </ActionIcon>
        <ActionIcon variant="light" onClick={() => setZoom((z) => Math.min(MAX_ZOOM, Math.round(z * 1.5)))}>
          ＋
        </ActionIcon>
        <Checkbox size="xs" label="選択範囲をリピート" checked={loop} onChange={(e) => setLoop(e.currentTarget.checked)} />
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
            <Button size="xs" variant="light" onClick={() => playFrom(selectionSpan[0] / 1000 - 1)}>
              ▶ 選択の手前から再生
            </Button>
          </>
        )}
        <Text size="xs" c="dimmed" ml="auto">
          ドラッグで移動 / 両端で伸縮 / Shift+クリックで範囲選択 / ←→ で移動（Shift でコマ送り） / ピンクの帯: ドラッグでサビを追加、クリックで削除
        </Text>
      </Group>
      <div
        ref={scrollRef}
        onScroll={(e) => setScrollLeft(e.currentTarget.scrollLeft)}
        style={{ overflowX: "auto", border: "1px solid var(--mantine-color-dark-4)", position: "relative" }}
      >
        <div style={{ width: durationMs * pxPerMs, height: TOTAL_H, position: "relative" }}>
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
          {candidateBlocks.map((c) => {
            if (c.endMs < visibleFrom || c.startMs > visibleTo) return null;
            const low = c.confidence !== undefined && c.confidence < LOW_CONFIDENCE;
            return (
              <div
                key={c.key}
                onClick={() => onSelect(c.range)}
                title={`AI 候補 ${c.text}  ${formatTime(c.startMs)}〜${formatTime(c.endMs)}  信頼度 ${c.confidence ?? "-"}`}
                style={{
                  position: "absolute",
                  top: CANDIDATE_TOP,
                  height: ROW_H - 2,
                  left: c.startMs * pxPerMs,
                  width: Math.max(2, (c.endMs - c.startMs) * pxPerMs),
                  boxSizing: "border-box",
                  background: low ? "#ffb3b3" : "#d0bfff",
                  color: "#1a1b1e",
                  border: "1px dashed #555",
                  fontSize: 12,
                  lineHeight: `${ROW_H - 4}px`,
                  overflow: "hidden",
                  whiteSpace: "nowrap",
                  userSelect: "none",
                  cursor: "pointer",
                }}
              >
                {c.text}
              </div>
            );
          })}
          <div
            ref={playheadRef}
            style={{ position: "absolute", top: 0, left: 0, width: 1, height: TOTAL_H, background: "#e22", pointerEvents: "none" }}
          />
        </div>
      </div>
    </section>
  );
}
