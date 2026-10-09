// タイムラインに出す、曲の照明の行と、全体を貫く拍の線。
// ブロックの配置・編集ができるのは、editing のとき（照明タブ）だけ。ほかのタブでは表示だけにする。

import type { Effect, LightGroup, LightingData } from "@liveline/shared";
import { type MouseEvent, type ReactNode } from "react";
import { LABEL_H, LaneLabel, ROW_H } from "../editor/SourceLanes";
import { barPosition, beatEndSec, beatIndexAt, lightingBlocks, moveBlock, movableBeats, resizeBlock, type LightingBlock } from "./editing";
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

// 照明の行に並べる、演出 1 つぶんのブロック。親の行（position: relative）の中の、startMs〜endMs の位置に出す。
// 端を掴むつまみなどは children で渡す
export function LightingBlockBox({
  effect,
  startMs,
  endMs,
  pxPerMs,
  top = 0,
  selected = false,
  children,
}: {
  effect: Effect;
  startMs: number;
  endMs: number;
  pxPerMs: number;
  top?: number;
  selected?: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      title={`${effectLabel(effect)}（速さ ${effect.speed}、明るさ ${effect.brightness}）`}
      style={{
        position: "absolute",
        top,
        height: ROW_H - 2,
        left: startMs * pxPerMs,
        width: Math.max(2, (endMs - startMs) * pxPerMs),
        boxSizing: "border-box",
        background: background(effect),
        border: selected ? "2px solid #fff" : "1px solid rgba(0, 0, 0, 0.4)",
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
      {children}
      {effectLabel(effect)}
    </div>
  );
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
  const { data } = draft;
  if (!data) return null;
  const { beats } = data;
  const steps: (Effect | null)[] = data.lanes[group];
  const same = sameEffectFor(group);
  const rowTop = top + LABEL_H;

  // 行の左端からの位置にある拍の番号。行はスクロールする中身の中にあるので、スクロール量は考えなくてよい
  const beatAt = (e: { clientX: number }, left: number) => beatIndexAt(beats, Math.max(0, (e.clientX - left) / pxPerMs) / 1000);

  // ブロックの上で押したときだけ、選んで掴む。それ以外は、タイムライン全体の押下で選択が外れる
  const startGrab = (e: MouseEvent<HTMLElement>) => {
    if (!editing || e.button !== 0) return;
    const left = e.currentTarget.getBoundingClientRect().left;
    const anchor = beatAt(e, left);
    if (draft.barMode) {
      draft.setFirstBarBeat(anchor);
      return;
    }
    const base = steps;
    const grabbed = lightingBlocks(base, same).find((b) => b.from <= anchor && anchor <= b.to);
    if (!grabbed) return;
    e.preventDefault();
    e.stopPropagation();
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
  };

  const placeAt = (e: MouseEvent<HTMLElement>) => {
    if (!editing || draft.barMode) return;
    draft.placeNew(group, beatAt(e, e.currentTarget.getBoundingClientRect().left));
  };

  const trackHover = (e: MouseEvent<HTMLElement>) => {
    draft.hover.current = { group, beat: beatAt(e, e.currentTarget.getBoundingClientRect().left) };
  };

  // ブロックの端を掴んで伸ばす縮める。掴んだブロックを選ぶ
  const startResize = (e: MouseEvent<HTMLElement>, block: LightingBlock, edge: "start" | "end") => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    draft.select(group, block.from);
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
      <LaneLabel top={top} label={RIG[group].label} />
      <div
        onMouseDown={startGrab}
        onDoubleClick={placeAt}
        onMouseMove={editing ? trackHover : undefined}
        onMouseLeave={() => (draft.hover.current = null)}
        style={{
          position: "absolute",
          top: rowTop,
          height: ROW_H - 2,
          left: 0,
          right: 0,
          background: "rgba(255, 255, 255, 0.04)",
          cursor: editing && draft.barMode ? "pointer" : "default",
        }}
      >
        {lightingBlocks(steps, same).map((block) => {
          const startMs = beats[block.from] * 1000;
          const endMs = beatEndSec(beats, block.to) * 1000;
          if (endMs < visibleFrom || startMs > visibleTo) return null;
          return (
            <LightingBlockBox
              key={block.from}
              effect={block.effect}
              startMs={startMs}
              endMs={endMs}
              pxPerMs={pxPerMs}
              selected={draft.selectedBlock?.group === group && block.from === draft.selectedBlock.from}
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
            </LightingBlockBox>
          );
        })}
      </div>
    </>
  );
}

/** 全体を貫く拍の線。小節の頭は太く、番号を添える。表示している範囲の拍だけを描く。offsetMs は、曲の頭がタイムラインの何ミリ秒目にあるか */
export function BeatLines({
  data,
  offsetMs = 0,
  height,
  pxPerMs,
  visibleFrom,
  visibleTo,
}: {
  data: LightingData | null;
  offsetMs?: number;
  height: number;
  pxPerMs: number;
  visibleFrom: number;
  visibleTo: number;
}) {
  if (!data) return null;
  const { beats, firstBarBeat, beatsPerBar } = data;
  const first = beatIndexAt(beats, (visibleFrom - offsetMs) / 1000);
  const last = beatIndexAt(beats, (visibleTo - offsetMs) / 1000);
  const lines = [];
  for (let i = first; i <= last; i++) {
    const ms = offsetMs + beats[i] * 1000;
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
