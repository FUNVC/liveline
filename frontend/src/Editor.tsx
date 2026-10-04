import { Tabs } from "@mantine/core";
import { IconDownload, IconFileText, IconHandFinger, IconMovie, IconSparkles } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { AiPanel } from "./AiPanel";
import { Annotator } from "./Annotator";
import { api, type Project } from "./api";
import type { CharRange } from "./edit";
import { ExportPanel } from "./ExportPanel";
import { emptyHistory, record, redo, undo, type History } from "./history";
import { LyricsPanel } from "./LyricsPanel";
import { TapTimeline } from "./TapTimeline";
import { Timeline } from "./Timeline";
import { VideoPanel } from "./VideoPanel";
import { TransportBar } from "./TransportBar";
import { seekTarget, transportAction } from "./shortcuts";
import { useAlignJob } from "./useAlignJob";

// Undo / Redo の対象。打ったタイミング（taps）や音源情報は含めない
const EDITABLE = ["textalive", "lyrics", "timings", "alignment", "chorusSections", "ai"] as const;
type Snapshot = Pick<Project, (typeof EDITABLE)[number]>;

const snapshotOf = (p: Project): Snapshot => ({
  textalive: p.textalive,
  lyrics: p.lyrics,
  timings: p.timings,
  alignment: p.alignment,
  chorusSections: p.chorusSections,
  ai: p.ai,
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
  const [tab, setTab] = useState<string | null>("lyrics");
  const [selection, setSelection] = useState<CharRange | null>(null);
  // AI 補正の要確認から見本タップに飛ぶときの、打つフレーズ。タブを直接開いたときは使わない
  const [tapPhrase, setTapPhrase] = useState<number | null>(null);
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

  // AI 補正の結果は、確定値とは別に最新のものだけを持つ。確定値にするのは、画面で採用したとき
  const align = useAlignJob(project.id, (ai) => update({ ai }));

  const step = (move: typeof undo) => {
    const result = move(history, snapshotOf(project));
    if (!result) return;
    setHistory(result.history);
    commit(result.value);
  };

  const togglePlay = () => {
    const audio = audioRef.current;
    if (audio?.paused) audio.play();
    else audio?.pause();
  };

  const seekBy = (sec: number) => {
    const audio = audioRef.current;
    if (audio) audio.currentTime = seekTarget(audio.currentTime, sec, project.audio!.durationMs / 1000);
  };

  const changeRate = (next: number) => {
    setRate(next);
    if (audioRef.current) audioRef.current.playbackRate = next;
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      // Space は、押した直後のボタンにフォーカスが残っていても、再生・一時停止にする
      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        step(e.shiftKey ? redo : undo);
        return;
      }
      const action = transportAction(e);
      if (action?.type === "seek") seekBy(action.sec);
      else if (action?.type === "rate") changeRate(action.rate);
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

  const ready = project.lyrics && project.timings;

  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column" }}>
      <audio ref={audioRef} src={api.audioUrl(project.id)} preload="auto" />
      <TransportBar
        audioRef={audioRef}
        durationMs={project.audio!.durationMs}
        rate={rate}
        onRate={changeRate}
        onSeek={seekBy}
        canUndo={history.past.length > 0}
        canRedo={history.future.length > 0}
        onUndo={() => step(undo)}
        onRedo={() => step(redo)}
      />
      {project.lyrics && !project.timings && <TapTimeline project={project} audioRef={audioRef} />}
      {ready && (
        <Timeline
          project={project}
          update={update}
          playFrom={playFrom}
          audioRef={audioRef}
          selection={selection}
          onSelect={setSelection}
        />
      )}
      <Tabs
        value={tab}
        onChange={(next) => {
          setTab(next);
          setTapPhrase(null);
        }}
        keepMounted={false}
        style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}
      >
        {/* 作業の順に並べる */}
        <Tabs.List px="md">
          <Tabs.Tab value="lyrics" leftSection={<IconFileText size={16} />}>
            歌詞・整列
          </Tabs.Tab>
          {project.lyrics && (
            <Tabs.Tab value="annotate" leftSection={<IconHandFinger size={16} />}>
              見本タップ
            </Tabs.Tab>
          )}
          <Tabs.Tab value="ai" leftSection={<IconSparkles size={16} />}>
            AI 補正
          </Tabs.Tab>
          {ready && (
            <Tabs.Tab value="video" leftSection={<IconMovie size={16} />}>
              映像
            </Tabs.Tab>
          )}
          <Tabs.Tab value="export" leftSection={<IconDownload size={16} />}>
            出力
          </Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="lyrics" p="md" style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
          <LyricsPanel project={project} update={update} playFrom={playFrom} />
        </Tabs.Panel>
        {project.lyrics && (
          <Tabs.Panel value="annotate" p="md" style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
            <Annotator project={project} update={update} playFrom={playFrom} audioRef={audioRef} initialPhrase={tapPhrase} />
          </Tabs.Panel>
        )}
        <Tabs.Panel value="ai" p="md" style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
          <AiPanel
            project={project}
            update={update}
            align={align}
            selection={selection}
            onSelect={setSelection}
            playFrom={playFrom}
            onTap={(phrase) => {
              setTapPhrase(phrase);
              setTab("annotate");
            }}
          />
        </Tabs.Panel>
        {ready && (
          <Tabs.Panel value="video" p="md" style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
            <VideoPanel project={project} update={update} audioRef={audioRef} />
          </Tabs.Panel>
        )}
        <Tabs.Panel value="export" p="md" style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
          <ExportPanel project={project} />
        </Tabs.Panel>
      </Tabs>
    </div>
  );
}
