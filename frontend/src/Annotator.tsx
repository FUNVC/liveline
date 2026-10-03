import { useEffect, useMemo, useState, type RefObject } from "react";
import type { Project } from "./api";
import { formatTime } from "./format";
import { applyAlignment, spans } from "./model";

// 再生を始めるとき、起点より手前から流して聴き取りの準備をする秒数
const LEAD_IN_SEC = 2;

// AI 補正の精度を測るための、手による正解付け。Space で単語の開始位置を打つ
export function Annotator({
  project,
  update,
  playFrom,
  audioRef,
}: {
  project: Project;
  update: (patch: Partial<Project>) => void;
  playFrom: (sec: number) => void;
  audioRef: RefObject<HTMLAudioElement | null>;
}) {
  const [latencyMs, setLatencyMs] = useState(0);
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(0);

  const { lyrics, timings, alignment } = project;
  const phrases = useMemo(() => spans(lyrics!, timings!.original), [lyrics, timings]);
  const marks = project.groundTruth ?? {};

  const range = phrases.slice(from, to + 1).flatMap((p) => p.words);
  const next = range.find((w) => marks[w.key] === undefined);

  const setMark = (key: string, ms: number | null) => {
    const { [key]: _, ...rest } = marks;
    update({ groundTruth: ms === null ? rest : { ...rest, [key]: Math.max(0, Math.round(ms)) } });
  };

  // 入力欄にフォーカスがないときだけ、Space で次の単語に印を付ける
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      const audio = audioRef.current;
      if (!audio) return;
      if (e.code === "Space") {
        e.preventDefault();
        if (next) setMark(next.key, audio.currentTime * 1000 - latencyMs);
      } else if (e.code === "Backspace") {
        e.preventDefault();
        const last = [...range].reverse().find((w) => marks[w.key] !== undefined);
        if (last) setMark(last.key, null);
      } else if (e.code === "KeyP") {
        if (audio.paused) audio.play();
        else audio.pause();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const expectedMs = (originalMs: number) => applyAlignment(alignment, originalMs);
  const label = (i: number) => `${i}: ${phrases[i].text}（${formatTime(phrases[i].startMs)}）`;

  return (
    <section>
      <h3>正解付け（AI 精度の評価用）</h3>
      <p>
        <label>
          タップの遅れ補正(ms){" "}
          <input
            type="number"
            step={10}
            value={latencyMs}
            style={{ width: 80 }}
            onChange={(e) => setLatencyMs(Number(e.target.value))}
          />
        </label>
      </p>
      <p>
        起点（開始フレーズ）{" "}
        <select
          value={from}
          onChange={(e) => {
            const v = Number(e.target.value);
            setFrom(v);
            if (to < v) setTo(v);
          }}
        >
          {phrases.map((_, i) => (
            <option key={i} value={i}>
              {label(i)}
            </option>
          ))}
        </select>
        <br />
        終了フレーズ{" "}
        <select value={to} onChange={(e) => setTo(Number(e.target.value))}>
          {phrases.map((_, i) => i >= from && (
            <option key={i} value={i}>
              {label(i)}
            </option>
          ))}
        </select>{" "}
        <button onClick={() => range[0] && playFrom(expectedMs(range[0].startMs) / 1000 - LEAD_IN_SEC)}>
          起点から再生
        </button>
      </p>
      <p>
        Space: 次の単語の開始に印 / Backspace: 直前の印を取り消す / P: 再生・一時停止。付けた数:{" "}
        {range.filter((w) => marks[w.key] !== undefined).length} / {range.length}
      </p>
      <table>
        <thead>
          <tr>
            <th>単語</th>
            <th>原本</th>
            <th>正解(ms)</th>
            <th>整列後との差(ms)</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {range.map((w) => {
            const mark = marks[w.key];
            return (
              <tr key={w.key} style={w === next ? { background: "#ffe9a8" } : undefined}>
                <td>{w.text}</td>
                <td>{formatTime(w.startMs)}</td>
                <td>
                  <input
                    type="number"
                    step={10}
                    style={{ width: 90 }}
                    value={mark ?? ""}
                    onChange={(e) => setMark(w.key, e.target.value === "" ? null : Number(e.target.value))}
                  />
                </td>
                <td>{mark === undefined ? "" : mark - expectedMs(w.startMs)}</td>
                <td>
                  <button onClick={() => playFrom((mark ?? expectedMs(w.startMs)) / 1000 - 0.5)}>▶</button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
