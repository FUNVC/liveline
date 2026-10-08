// タイムラインに出す、曲の照明の行と、全体を貫く拍の線。
// なぞって編集できるのは、editing のとき（照明タブ）だけ。ほかのタブでは表示だけにする。

import type { Effect, LightGroup } from "@liveline/shared";
import { type MouseEvent } from "react";
import { LABEL_H, LaneLabel, ROW_H } from "../editor/SourceLanes";
import { barPosition, beatEndSec, beatIndexAt, lightingBlocks, clampToEmpty, moveBlock, movableBeats, paintRange, resizeBlock, type LightingBlock } from "./editing";
import { effectLabel } from "./effects";
import { RIG } from "./rig";
import { rgbCss, scaleRgb } from "./Swatch";
import { sameEffectFor } from "./track";
import type { LightingDraft } from "./useLightingDraft";

// ブロックの端を掴める幅
const EDGE_PX = 6;

export const LIGHTING_LANE_H = LABEL_H + ROW_H;

export function background(effect: Effect): string {
  if (effect.palette === "rainbow") return "linear-gradient(90deg, red, yellow, lime, cyan, blue, magenta)";
  return rgbCss(scaleRgb(effect.color, effect.brightness));
}

export function LightingLane({
  draft,
  group,
  top,
  pxPerMs,
  visibleFrom,
  visibleTo,
  editing,
}: {
  draft: LightingDraft;
  group: LightGroup;
  top: number;
  pxPerMs: number;
  // 表示している範囲（ミリ秒）
  visibleFrom: number;
  visibleTo: number;
  editing: boolean;
}) {
  const { data, tool } = draft;
  if (!data) return null;
  const { beats } = data;
  const steps: (Effect | null)[] = data.lanes[group];
  const same = sameEffectFor(group);
  const rowTop = top + LABEL_H;

  // 行の左端からの位置にある拍の番号。行はスクロールする中身の中にあるので、スクロール量は考えなくてよい
  const beatAt = (e: { clientX: number }, left: number) => beatIndexAt(beats, Math.max(0, (e.clientX - left) / pxPerMs) / 1000);

  const startPaint = (e: MouseEvent<HTMLElement>) => {
    if (!editing) return;
    e.preventDefault();
    const left = e.currentTarget.getBoundingClientRect().left;
    const anchor = beatAt(e, left);
    // 行をクリックすると、そのグループが編集対象になる
    draft.setGroup(group);
    // 右クリックは、選んでいるツールにかかわらず消す
    const erasing = e.button === 2;
    if (tool.mode === "bar" && !erasing) {
      draft.setFirstBarBeat(anchor);
      return;
    }
    const value = erasing || tool.mode === "erase" ? null : tool.brushes[group];
    const base = steps;
    // 塗るのは何もない拍からだけ。ブロックの上は塗り重ねず、クリックで選び、掴んで動かす
    const grabbed = value ? lightingBlocks(base, same).find((b) => b.from <= anchor && anchor <= b.to) : undefined;
    if (grabbed) {
      draft.select(group, anchor);
      let moved = false;
      const onMove = (m: globalThis.MouseEvent) => {
        const d = movableBeats(base, grabbed, beatAt(m, left) - anchor);
        moved ||= d !== 0;
        draft.paint(group, moveBlock(base, grabbed, d));
        draft.select(group, anchor + d);
      };
      const onUp = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        if (moved) draft.commitPaint(group, base);
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
      return;
    }
    if (value) draft.select(group, null);
    const limit = (beat: number) => (value ? clampToEmpty(base, anchor, beat) : beat);
    draft.paint(group, paintRange(base, anchor, anchor, value));
    const onMove = (m: globalThis.MouseEvent) => draft.paint(group, paintRange(base, anchor, limit(beatAt(m, left)), value));
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      draft.commitPaint(group, base);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  // ブロックの端を掴んで伸ばす縮める。行の paint は始めない
  const startResize = (e: MouseEvent<HTMLElement>, block: LightingBlock, edge: "start" | "end") => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const left = e.currentTarget.parentElement!.parentElement!.getBoundingClientRect().left;
    const base = steps;
    const onMove = (m: globalThis.MouseEvent) => draft.paint(group, resizeBlock(base, block, edge, beatAt(m, left)));
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      draft.commitPaint(group, base);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <>
      <LaneLabel top={top} label={editing ? `${RIG[group].label}（なぞって編集）` : RIG[group].label} />
      <div
        onMouseDown={startPaint}
        onContextMenu={(e) => editing && e.preventDefault()}
        style={{
          position: "absolute",
          top: rowTop,
          height: ROW_H - 2,
          left: 0,
          right: 0,
          background: "rgba(255, 255, 255, 0.04)",
          cursor: !editing ? "default" : tool.mode === "bar" ? "pointer" : "crosshair",
        }}
      >
        {lightingBlocks(steps, same).map((block) => {
          const startMs = beats[block.from] * 1000;
          const endMs = beatEndSec(beats, block.to) * 1000;
          if (endMs < visibleFrom || startMs > visibleTo) return null;
          return (
            <div
              key={block.from}
              title={`${effectLabel(block.effect)}（速さ ${block.effect.speed}、明るさ ${block.effect.brightness}）`}
              style={{
                position: "absolute",
                top: 0,
                height: ROW_H - 2,
                left: startMs * pxPerMs,
                width: Math.max(2, (endMs - startMs) * pxPerMs),
                boxSizing: "border-box",
                background: background(block.effect),
                border: draft.selectedBlock?.group === group && block.from === draft.selectedBlock.from ? "2px solid #fff" : "1px solid rgba(0, 0, 0, 0.4)",
                fontSize: 11,
                lineHeight: `${ROW_H - 4}px`,
                color: "#fff",
                textShadow: "0 0 2px #000",
                paddingLeft: 3,
                overflow: "hidden",
                whiteSpace: "nowrap",
                pointerEvents: "none",
              }}
            >
              {editing &&
                (["start", "end"] as const).map((edge) => (
                  <span
                    key={edge}
                    onMouseDown={(e) => startResize(e, block, edge)}
                    style={{
                      position: "absolute",
                      top: 0,
                      bottom: 0,
                      [edge === "start" ? "left" : "right"]: 0,
                      width: Math.min(EDGE_PX, (endMs - startMs) * pxPerMs / 3),
                      cursor: "ew-resize",
                      pointerEvents: "auto",
                    }}
                  />
                ))}
              {effectLabel(block.effect)}
            </div>
          );
        })}
      </div>
    </>
  );
}

/** 全体を貫く拍の線。小節の頭は太く、番号を添える。表示している範囲の拍だけを描く */
export function BeatLines({
  draft,
  height,
  pxPerMs,
  visibleFrom,
  visibleTo,
}: {
  draft: LightingDraft;
  height: number;
  pxPerMs: number;
  visibleFrom: number;
  visibleTo: number;
}) {
  const { data } = draft;
  if (!data) return null;
  const { beats, firstBarBeat, beatsPerBar } = data;
  const first = beatIndexAt(beats, visibleFrom / 1000);
  const last = beatIndexAt(beats, visibleTo / 1000);
  const lines = [];
  for (let i = first; i <= last; i++) {
    const ms = beats[i] * 1000;
    if (ms < visibleFrom || ms > visibleTo) continue;
    const pos = barPosition(i, firstBarBeat, beatsPerBar);
    const barHead = pos?.beat === 0;
    lines.push(
      <div
        key={i}
        style={{
          position: "absolute",
          top: 0,
          left: ms * pxPerMs,
          width: barHead ? 2 : 1,
          height,
          background: barHead ? "rgba(255, 220, 100, 0.55)" : "rgba(255, 255, 255, 0.14)",
          pointerEvents: "none",
        }}
      >
        {barHead && (
          <span style={{ position: "absolute", top: 0, left: 3, fontSize: 10, color: "rgba(255, 220, 100, 0.9)" }}>{pos.bar}</span>
        )}
      </div>,
    );
  }
  return <>{lines}</>;
}
