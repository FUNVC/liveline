// 曲ページとライブの再生画面で共通のタイムラインの枠。ズーム・スクロール・秒数の目盛り・再生位置の線・
// 拍の線とプレビューの表示切り替えを持つ。中身（行）は children が、位置の単位をミリ秒として描く。

import { ActionIcon, Switch, Group } from "@mantine/core";
import { IconMinus, IconPlus } from "@tabler/icons-react";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import { drawRuler, RULER_H, type RulerSegment } from "../timing/ruler";

const MIN_ZOOM = 2;
const MAX_ZOOM = 800;
// 再生カーソルを固定するときの、表示領域の左端からの位置（幅に対する割合）
const CURSOR_RATIO = 0.2;

// 表示の状態。枠と、中の行（描画やドラッグの計算）の両方が使うので、使う側で持って枠に渡す
export function useTimelineView(initialZoom: number) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(initialZoom); // 1 秒あたりの px
  const [scrollLeft, setScrollLeft] = useState(0);
  const [viewWidth, setViewWidth] = useState(800);
  const [showBeats, setShowBeats] = useState(true);
  const [showPreview, setShowPreview] = useState(false);
  const [showAudio, setShowAudio] = useState(false);
  const [fixedCursor, setFixedCursor] = useState(false);
  const pxPerMs = zoom / 1000;

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setViewWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return {
    scrollRef,
    zoom,
    setZoom,
    pxPerMs,
    scrollLeft,
    setScrollLeft,
    viewWidth,
    showBeats,
    setShowBeats,
    showPreview,
    setShowPreview,
    showAudio,
    setShowAudio,
    fixedCursor,
    setFixedCursor,
    // 表示している範囲（ミリ秒）。端の少し外まで含む
    visibleFrom: scrollLeft / pxPerMs - 1000,
    visibleTo: (scrollLeft + viewWidth) / pxPerMs + 1000,
  };
}

export type TimelineView = ReturnType<typeof useTimelineView>;

export function TimelineFrame({
  view,
  totalSec,
  segments,
  position,
  playing,
  onSeek,
  leading,
  tools,
  hint,
  preview,
  audioOutput,
  hasBeats,
  bodyHeight,
  children,
}: {
  view: TimelineView;
  totalSec: number;
  // 秒数の目盛りを付ける区間
  segments: readonly RulerSegment[];
  // 再生位置（秒）と、再生中か。毎フレーム読む
  position: () => number;
  playing: () => boolean;
  // 目盛りをクリックしたときの位置（秒）。シークできないときは渡さない
  onSeek?: (sec: number) => void;
  // 左端に出す操作（再生ボタンなど）
  leading?: ReactNode;
  // ズームと表示切り替えの間に出す、画面ごとの表示の操作
  tools?: ReactNode;
  // 右端に出す説明
  hint?: ReactNode;
  // 渡すと「プレビュー」のスイッチが出て、オンにすると行の左に出す
  preview?: ReactNode;
  // 渡すと「音声出力」のスイッチが出て、オンにすると行の右に、行と同じ高さで出す
  audioOutput?: ReactNode;
  // 拍の線を出せるか（演出データがあるか）
  hasBeats: boolean;
  // 目盛りの下の行の高さ
  bodyHeight: number;
  children: ReactNode;
}) {
  const { scrollRef, zoom, setZoom, scrollLeft, setScrollLeft, viewWidth, showBeats, setShowBeats, showPreview, setShowPreview, showAudio, setShowAudio, fixedCursor, setFixedCursor } = view;
  const rulerRef = useRef<HTMLCanvasElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const totalH = RULER_H + bodyHeight;

  useEffect(() => {
    if (rulerRef.current) drawRuler(rulerRef.current, segments, zoom, scrollLeft, viewWidth);
  }, [segments, zoom, scrollLeft, viewWidth]);

  // 再生位置の線、再生中の追従スクロール。固定のときは、線が表示領域の左から CURSOR_RATIO の位置に来るよう、行の側を動かす
  // （曲の頭の近くでは、スクロールが 0 より戻らないので線のほうが動く）
  const positionRef = useRef(position);
  positionRef.current = position;
  const playingRef = useRef(playing);
  playingRef.current = playing;
  useEffect(() => {
    let id = 0;
    // 止まっている間は、位置が変わったときだけ合わせる（手でスクロールできるように）
    let lastX: number | null = null;
    const tick = () => {
      const scroller = scrollRef.current;
      if (scroller && playheadRef.current) {
        const x = positionRef.current() * zoom;
        playheadRef.current.style.transform = `translateX(${x}px)`;
        if (fixedCursor) {
          if (playingRef.current() || x !== lastX) scroller.scrollLeft = Math.max(0, x - scroller.clientWidth * CURSOR_RATIO);
        } else if (playingRef.current() && (x < scroller.scrollLeft || x > scroller.scrollLeft + scroller.clientWidth - 40)) {
          scroller.scrollLeft = Math.max(0, x - 40);
        }
        lastX = x;
      }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [zoom, scrollRef, fixedCursor]);

  const seek = (e: MouseEvent<HTMLElement>) => {
    // canvas は sticky で表示領域の左端に固定されているので、スクロール量を足して時間軸上の位置に直す
    const left = e.currentTarget.getBoundingClientRect().left;
    onSeek?.(Math.max(0, (e.clientX - left + scrollLeft) / zoom));
  };

  // 何もない背景を押して離したときも、目盛りと同じように再生位置を移す。行の要素は、背景として扱うものに data-timeline-bg を付ける。
  // 掴んで動かしたあとに背景の上で離したときは、移さない
  const pressedBackground = useRef(false);
  const isBackground = (e: MouseEvent<HTMLElement>) => e.target === e.currentTarget || (e.target as HTMLElement).dataset.timelineBg !== undefined;
  const seekBackground = (e: MouseEvent<HTMLElement>) => {
    if (!onSeek || !pressedBackground.current || !isBackground(e)) return;
    onSeek(Math.max(0, (e.clientX - e.currentTarget.getBoundingClientRect().left) / zoom));
  };

  return (
    <section>
      <Group gap="sm" py={6}>
        {leading}
        <ActionIcon variant="light" onClick={() => setZoom((z) => Math.max(MIN_ZOOM, Math.round(z / 1.5)))}>
          <IconMinus size={16} />
        </ActionIcon>
        <ActionIcon variant="light" onClick={() => setZoom((z) => Math.min(MAX_ZOOM, Math.round(z * 1.5)))}>
          <IconPlus size={16} />
        </ActionIcon>
        {tools}
        <Switch size="xs" label="再生カーソル固定" checked={fixedCursor} onChange={(e) => setFixedCursor(e.currentTarget.checked)} />
        {hasBeats && <Switch size="xs" label="拍の線" checked={showBeats} onChange={(e) => setShowBeats(e.currentTarget.checked)} />}
        {preview && <Switch size="xs" label="プレビュー" checked={showPreview} onChange={(e) => setShowPreview(e.currentTarget.checked)} />}
        {audioOutput && <Switch size="xs" label="音声出力" checked={showAudio} onChange={(e) => setShowAudio(e.currentTarget.checked)} />}
        {hint}
      </Group>
      <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
        {showPreview && preview}
        <div
          ref={scrollRef}
          onScroll={(e) => setScrollLeft(e.currentTarget.scrollLeft)}
          style={{ flex: 1, minWidth: 0, overflowX: "auto", border: "1px solid var(--mantine-color-dark-4)", position: "relative" }}
        >
          <div
            onMouseDownCapture={(e) => (pressedBackground.current = isBackground(e))}
            onClick={seekBackground}
            style={{ width: totalSec * zoom, height: totalH, position: "relative" }}
          >
            <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: RULER_H }}>
              <canvas
                ref={rulerRef}
                onClick={onSeek && seek}
                style={{ position: "sticky", left: 0, display: "block", width: viewWidth, height: RULER_H, cursor: onSeek ? "pointer" : "default" }}
              />
            </div>
            {children}
            <div ref={playheadRef} style={{ position: "absolute", top: 0, left: 0, width: 1, height: totalH, background: "#e22", pointerEvents: "none" }} />
          </div>
        </div>
        {showAudio && audioOutput && <div style={{ alignSelf: "stretch", display: "flex", flexShrink: 0 }}>{audioOutput}</div>}
      </div>
    </section>
  );
}
