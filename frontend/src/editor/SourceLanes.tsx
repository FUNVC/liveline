import { Checkbox, Group } from "@mantine/core";
import { formatTime } from "../shared/format";
import type { CharRange } from "../timing/edit";
import { LOW_COLOR, type LaneGroup } from "../timing/laneData";

export const LABEL_H = 14;
export const ROW_H = 28;

export const lanesHeight = (groups: LaneGroup[]) =>
  groups.reduce((height, g) => height + LABEL_H + g.lanes.length * ROW_H, 0);

// 段ごとの見出し。横スクロールしても、見出しは表示領域の左端に残る。
// 下の段の内容と半分被らないよう、見出しの高さの半分だけ上にずらす
export function LaneLabel({ top, label }: { top: number; label: string }) {
  return (
    <div style={{ position: "absolute", top: top - LABEL_H / 2, left: 0, right: 0, height: LABEL_H, pointerEvents: "none" }}>
      <span
        style={{
          position: "sticky",
          left: 6,
          fontSize: 10,
          lineHeight: `${LABEL_H}px`,
          color: "#c1c2c5",
          background: "rgba(26, 27, 30, 0.85)",
          padding: "0 6px",
          borderRadius: 2,
        }}
      >
        {label}
      </span>
    </div>
  );
}

// 出どころごとの時刻や歌声の検出結果を、確定値の下に読み取り専用で並べる。ブロックをクリックすると、その範囲を選択する
export function SourceLanes({
  groups,
  top,
  pxPerMs,
  visibleFrom,
  visibleTo,
  onSelect,
}: {
  groups: LaneGroup[];
  top: number;
  pxPerMs: number;
  visibleFrom: number;
  visibleTo: number;
  onSelect?: (range: CharRange) => void;
}) {
  let y = top;
  return (
    <>
      {groups.map((group) => {
        const labelTop = y;
        y += LABEL_H;
        return (
          <div key={group.id}>
            <LaneLabel top={labelTop} label={group.label} />
            {group.lanes.map((lane) => {
              const laneTop = y;
              y += ROW_H;
              return lane.blocks.map((b) => {
                if (b.endMs < visibleFrom || b.startMs > visibleTo) return null;
                if (b.mark) {
                  return (
                    <div
                      key={`${group.id}-${lane.id}-${b.key}`}
                      title={`${group.label}: ${b.text} ${formatTime(b.startMs)}`}
                      style={{
                        position: "absolute",
                        top: laneTop,
                        height: ROW_H - 2,
                        left: b.startMs * pxPerMs,
                        width: 2,
                        background: lane.color,
                        fontSize: 11,
                        color: "#c1c2c5",
                        whiteSpace: "nowrap",
                        pointerEvents: "none",
                      }}
                    >
                      <span style={{ position: "absolute", left: 4 }}>{b.text}</span>
                    </div>
                  );
                }
                return (
                  <div
                    key={`${group.id}-${lane.id}-${b.key}`}
                    onClick={onSelect && b.range ? () => onSelect(b.range!) : undefined}
                    title={`${group.label} ${lane.label}: ${b.text}  ${formatTime(b.startMs)}〜${formatTime(b.endMs)}`}
                    style={{
                      position: "absolute",
                      top: laneTop,
                      height: ROW_H - 2,
                      left: b.startMs * pxPerMs,
                      width: Math.max(2, (b.endMs - b.startMs) * pxPerMs),
                      boxSizing: "border-box",
                      background: b.low ? LOW_COLOR : lane.color,
                      color: "#1a1b1e",
                      opacity: !b.sung || b.done ? 0.4 : 1,
                      border: "1px dashed #555",
                      fontSize: 12,
                      lineHeight: `${ROW_H - 4}px`,
                      overflow: "hidden",
                      whiteSpace: "nowrap",
                      userSelect: "none",
                      cursor: onSelect && b.range ? "pointer" : "default",
                    }}
                  >
                    {b.text}
                  </div>
                );
              });
            })}
          </div>
        );
      })}
    </>
  );
}

// 段のグループごとの表示・非表示
export function LaneToggles({
  groups,
  hidden,
  onToggle,
}: {
  groups: LaneGroup[];
  hidden: Set<string>;
  onToggle: (id: string) => void;
}) {
  return (
    <Group gap="sm">
      {groups.map((g) => (
        <Checkbox key={g.id} size="xs" label={g.label} checked={!hidden.has(g.id)} onChange={() => onToggle(g.id)} />
      ))}
    </Group>
  );
}
