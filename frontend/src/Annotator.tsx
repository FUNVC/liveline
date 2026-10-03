import { useEffect, useMemo, useRef, useState } from "react";
import { api, type Project } from "./api";

type Word = { key: string; phrase: number; text: string; originalMs: number };

const RATES = [0.5, 0.75, 1];
// 再生を始めるとき、起点より手前から流して聴き取りの準備をする秒数
const LEAD_IN_SEC = 2;

const fmt = (ms: number) => (ms / 1000).toFixed(2);

export function Annotator({
  project,
  onChange,
}: {
  project: Project;
  onChange: (project: Project) => void;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [rate, setRate] = useState(0.75);
  const [latencyMs, setLatencyMs] = useState(0);
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(0);

  const phrases = project.textalive?.lyrics.phrases ?? [];
  const offsetMs = project.offsetMs ?? 0;
  const marks = project.groundTruth ?? {};

  const words = useMemo<Word[]>(
    () =>
      phrases.flatMap((p, pi) =>
        p.words.map((w, wi) => ({
          key: `${pi}-${wi}`,
          phrase: pi,
          text: w.characters.map((c) => c.char).join(""),
          originalMs: w.characters[0].startTime,
        })),
      ),
    [phrases],
  );
  const range = words.filter((w) => w.phrase >= from && w.phrase <= to);
  const next = range.find((w) => marks[w.key] === undefined);

  const update = (patch: Partial<Project>) => {
    const updated = { ...project, ...patch };
    onChange(updated);
    api.saveProject(updated);
  };
  const setMark = (key: string, ms: number | null) => {
    const { [key]: _, ...rest } = marks;
    update({ groundTruth: ms === null ? rest : { ...rest, [key]: Math.max(0, Math.round(ms)) } });
  };

  const playFrom = (sec: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = Math.max(0, sec);
    audio.playbackRate = rate;
    audio.play();
  };
  const playRange = () => {
    const first = range[0];
    if (first) playFrom((first.originalMs + offsetMs) / 1000 - LEAD_IN_SEC);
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
        audio.paused ? audio.play() : audio.pause();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const importLyrics = async (file: File) => {
    const entry = JSON.parse(await file.text());
    if (!entry?.lyrics?.phrases) {
      window.alert("TextAlive の JSON（lyrics.phrases を持つもの）ではありません");
      return;
    }
    update({ textalive: { lyrics: entry.lyrics }, groundTruth: {} });
    setFrom(0);
    setTo(0);
  };

  const phraseLabel = (pi: number) =>
    `${pi}: ${phrases[pi].words.map((w) => w.characters.map((c) => c.char).join("")).join("")}（${fmt(phrases[pi].words[0].characters[0].startTime)}s）`;

  return (
    <section>
      <audio ref={audioRef} src={api.audioUrl(project.id)} controls style={{ width: "100%" }} />
      <p>
        <label>
          速度{" "}
          <select value={rate} onChange={(e) => {
            setRate(Number(e.target.value));
            if (audioRef.current) audioRef.current.playbackRate = Number(e.target.value);
          }}>
            {RATES.map((r) => <option key={r} value={r}>{r}x</option>)}
          </select>
        </label>{" "}
        <label>
          全体オフセット(ms){" "}
          <input type="number" step={10} value={offsetMs} style={{ width: 80 }}
            onChange={(e) => update({ offsetMs: Number(e.target.value) })} />
        </label>{" "}
        <label>
          タップの遅れ補正(ms){" "}
          <input type="number" step={10} value={latencyMs} style={{ width: 80 }}
            onChange={(e) => setLatencyMs(Number(e.target.value))} />
        </label>
      </p>
      <p>
        TextAlive の JSON:{" "}
        <input type="file" accept="application/json,.json"
          onChange={(e) => e.target.files?.[0] && importLyrics(e.target.files[0])} />
      </p>
      {phrases.length > 0 && (
        <>
          <p>
            起点（開始フレーズ）{" "}
            <select value={from} onChange={(e) => {
              const v = Number(e.target.value);
              setFrom(v);
              if (to < v) setTo(v);
            }}>
              {phrases.map((_, i) => <option key={i} value={i}>{phraseLabel(i)}</option>)}
            </select>
            <br />
            終了フレーズ{" "}
            <select value={to} onChange={(e) => setTo(Number(e.target.value))}>
              {phrases.map((_, i) => i >= from && <option key={i} value={i}>{phraseLabel(i)}</option>)}
            </select>{" "}
            <button onClick={playRange}>起点から再生</button>
          </p>
          <p>
            Space: 次の単語の開始に印 / Backspace: 直前の印を取り消す / P: 再生・一時停止。
            付けた数: {range.filter((w) => marks[w.key] !== undefined).length} / {range.length}
          </p>
          <table>
            <thead>
              <tr><th>単語</th><th>原本(s)</th><th>正解(ms)</th><th>差(ms)</th><th /></tr>
            </thead>
            <tbody>
              {range.map((w) => {
                const mark = marks[w.key];
                return (
                  <tr key={w.key} style={w === next ? { background: "#ffe9a8" } : undefined}>
                    <td>{w.text}</td>
                    <td>{fmt(w.originalMs)}</td>
                    <td>
                      <input type="number" step={10} style={{ width: 90 }} value={mark ?? ""}
                        onChange={(e) => setMark(w.key, e.target.value === "" ? null : Number(e.target.value))} />
                    </td>
                    <td>{mark === undefined ? "" : Math.round(mark - w.originalMs - offsetMs)}</td>
                    <td>
                      <button onClick={() => playFrom((mark ?? w.originalMs + offsetMs) / 1000 - 0.5)}>▶</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
