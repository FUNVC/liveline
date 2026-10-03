import { useEffect, useRef, useState } from "react";
import { Annotator } from "./Annotator";
import { api, type Project } from "./api";
import { ExportPanel } from "./ExportPanel";
import { emptyHistory, record, redo, undo, type History } from "./history";
import { LyricsPanel } from "./LyricsPanel";
import { Timeline } from "./Timeline";

const RATES = [0.5, 0.75, 1];

// Undo / Redo の対象。正解付け（groundTruth）や音源情報は含めない
const EDITABLE = ["textalive", "lyrics", "timings", "alignment", "chorusSections"] as const;
type Snapshot = Pick<Project, (typeof EDITABLE)[number]>;

const snapshotOf = (p: Project): Snapshot => ({
  textalive: p.textalive,
  lyrics: p.lyrics,
  timings: p.timings,
  alignment: p.alignment,
  chorusSections: p.chorusSections,
});

export function Editor({
  project,
  onChange,
}: {
  project: Project;
  onChange: (project: Project) => void;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [rate, setRate] = useState(1);

  const [history, setHistory] = useState<History<Snapshot>>(emptyHistory);

  const commit = (patch: Partial<Project>) => {
    const updated = { ...project, ...patch };
    onChange(updated);
    api.saveProject(updated);
  };

  const update = (patch: Partial<Project>) => {
    if (EDITABLE.some((key) => key in patch)) {
      setHistory((h) => record(h, snapshotOf(project)));
    }
    commit(patch);
  };

  const step = (move: typeof undo) => {
    const result = move(history, snapshotOf(project));
    if (!result) return;
    setHistory(result.history);
    commit(result.value);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (["INPUT", "TEXTAREA"].includes(target.tagName)) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        step(e.shiftKey ? redo : undo);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const playFrom = (sec: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = Math.max(0, sec);
    audio.playbackRate = rate;
    audio.play();
  };

  return (
    <>
      <audio ref={audioRef} src={api.audioUrl(project.id)} controls style={{ width: "100%" }} />
      <p>
        <label>
          速度{" "}
          <select
            value={rate}
            onChange={(e) => {
              setRate(Number(e.target.value));
              if (audioRef.current) audioRef.current.playbackRate = Number(e.target.value);
            }}
          >
            {RATES.map((r) => (
              <option key={r} value={r}>
                {r}x
              </option>
            ))}
          </select>
        </label>{" "}
        <button disabled={history.past.length === 0} onClick={() => step(undo)}>
          元に戻す
        </button>{" "}
        <button disabled={history.future.length === 0} onClick={() => step(redo)}>
          やり直す
        </button>
      </p>
      <LyricsPanel project={project} update={update} playFrom={playFrom} />
      {project.lyrics && project.timings && (
        <Timeline project={project} update={update} playFrom={playFrom} audioRef={audioRef} />
      )}
      <ExportPanel project={project} />
      {project.lyrics && project.timings && (
        <Annotator project={project} update={update} playFrom={playFrom} audioRef={audioRef} />
      )}
    </>
  );
}
