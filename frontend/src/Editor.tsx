import { useRef, useState } from "react";
import { Annotator } from "./Annotator";
import { api, type Project } from "./api";
import { LyricsPanel } from "./LyricsPanel";

const RATES = [0.5, 0.75, 1];

export function Editor({
  project,
  onChange,
}: {
  project: Project;
  onChange: (project: Project) => void;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [rate, setRate] = useState(1);

  const update = (patch: Partial<Project>) => {
    const updated = { ...project, ...patch };
    onChange(updated);
    api.saveProject(updated);
  };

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
        </label>
      </p>
      <LyricsPanel project={project} update={update} playFrom={playFrom} />
      {project.lyrics && project.timings && (
        <Annotator project={project} update={update} playFrom={playFrom} audioRef={audioRef} />
      )}
    </>
  );
}
