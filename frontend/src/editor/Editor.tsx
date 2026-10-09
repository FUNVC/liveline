import { Divider, Stack, Tabs, Text } from "@mantine/core";
import { IconBulb, IconFileText, IconMovie, IconSettings } from "@tabler/icons-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Annotator } from "./Annotator";
import { api, type Project } from "../shared/api";
import { CheckPanel } from "./CheckPanel";
import { correctTaps, tapsChanged, type Check } from "../timing/correct";
import type { CharRange } from "../timing/edit";
import { emptyHistory, record, redo, undo, type History } from "../timing/history";
import { BeatSettings } from "../lighting/BeatSettings";
import { LightingEditor } from "../lighting/LightingEditor";
import { useLightingDraft } from "../lighting/useLightingDraft";
import { LyricsPanel } from "../lyrics/LyricsPanel";
import { tapsFromTimings, timingsFromTaps } from "../timing/timingsFromTaps";
import type { VoiceView } from "../timing/laneData";
import { Timeline } from "./Timeline";
import { useSongVideos } from "../video/useSongVideos";
import { VersionTab } from "../video/VersionTab";
import { VideoPanel } from "../video/VideoPanel";
import { TransportBar } from "./TransportBar";
import { isTypingTarget, seekTarget, transportAction } from "../timing/shortcuts";
import { useCheckJob } from "./useCheckJob";
import { useSongLiveId } from "../shared/songLive";
import { notifyError } from "../shared/notify";
import { serial } from "../shared/serial";

// ドラッグやタップで続けて保存するので、順番に送る（古い内容の保存があとに届いて残らないように）
const saveProjectInOrder = serial();

// Undo / Redo の対象。音源情報は含めない
const EDITABLE = ["textalive", "lyrics", "timings", "taps", "alignment", "chorusSections"] as const;
type Snapshot = Pick<Project, (typeof EDITABLE)[number]>;

const snapshotOf = (p: Project): Snapshot => ({
  textalive: p.textalive,
  lyrics: p.lyrics,
  timings: p.timings,
  taps: p.taps,
  alignment: p.alignment,
  chorusSections: p.chorusSections,
});

export const EDITOR_TABS = ["general", "lyrics", "annotate", "check", "video", "lyricVideo", "motionVideo", "lighting"] as const;
export type EditorTab = (typeof EDITOR_TABS)[number];

// 上の段のタブと、その下の段に並ぶページ。URL はページ id の 1 段のままにして、ルーティングを変えずに 2 段に見せる
type TabGroup = { id: string; label: string; icon: typeof IconSettings; pages: EditorTab[] };
const TAB_GROUPS: TabGroup[] = [
  { id: "general", label: "一般", icon: IconSettings, pages: ["general"] },
  { id: "lyrics", label: "歌詞", icon: IconFileText, pages: ["lyrics", "annotate", "check"] },
  { id: "video", label: "映像", icon: IconMovie, pages: ["video", "lyricVideo", "motionVideo"] },
  { id: "lighting", label: "照明", icon: IconBulb, pages: ["lighting"] },
];

// 下の段に出すページの名前。ページが 1 つだけのタブは下の段を出さないので持たない
const PAGE_LABELS: Partial<Record<EditorTab, string>> = {
  lyrics: "歌詞取り込み",
  annotate: "歌詞タップ",
  check: "歌詞タイミング補正",
  video: "リリックビデオ書き出し",
  lyricVideo: "リリックビデオ",
  motionVideo: "モデルビデオ",
};

export function Editor({
  project,
  tab,
  onTabChange,
  onChange,
  general,
}: {
  project: Project;
  // 開いているタブは URL で持つ
  tab: EditorTab;
  onTabChange: (tab: EditorTab, options?: { replace?: boolean }) => void;
  onChange: (project: Project) => void;
  // 「一般」タブの中身。音源がなくても開けるので、Editor の外（SongPage）で作る
  general: ReactNode;
}) {
  const liveId = useSongLiveId();
  const videos = useSongVideos(liveId, project.id);
  const audioRef = useRef<HTMLAudioElement>(null);
  // 照明の自動保存は、待っている間に歌詞などが変わっても、そのときの最新の状態に重ねて保存する
  const commitRef = useRef<(patch: Partial<Project>) => void>(() => {});
  const lightingDraft = useLightingDraft(liveId, project, audioRef, videos, (lighting) => commitRef.current({ lighting }));
  const [rate, setRate] = useState(1);
  const [returnOnPause, setReturnOnPause] = useState(false);
  // 再生を始めた位置。Space で一時停止したときの巻き戻し先
  const playStartRef = useRef(0);
  const [selection, setSelection] = useState<CharRange | null>(null);
  // 補正・確定の要確認から見本タップに飛ぶときの、打つフレーズ。タブを直接開いたときは使わない
  const [tapPhrase, setTapPhrase] = useState<number | null>(null);
  const [history, setHistory] = useState<History<Snapshot>>(emptyHistory);

  const commit = (patch: Partial<Project>) => {
    const updated = { ...project, ...patch };
    onChange(updated);
    saveProjectInOrder(() => api.saveProject(liveId, updated)).catch(notifyError);
  };
  commitRef.current = commit;

  // group は、続けて行う変更を 1 回の取り消しにまとめるときの名前（history.ts の record）
  const update = (patch: Partial<Project>, group?: string) => {
    // タイムラインのドラッグや補正の反映で確定値だけが変わったときは、打ってあるタップも確定値の位置に揃える。
    // 歌詞が変わるときは、タップのキーの対応が変わるので揃えない
    if (patch.timings && !("taps" in patch) && !("lyrics" in patch) && project.lyrics && project.taps) {
      const taps = tapsFromTimings(project.lyrics, project.taps, patch.timings.confirmed);
      if (tapsChanged(project.taps, taps)) patch = { ...patch, taps };
    }
    if (EDITABLE.some((key) => key in patch)) {
      setHistory((h) => record(h, snapshotOf(project), group));
    }
    commit(patch);
  };

  // 歌声で確認した結果は保存せず、画面で持つ。補正は、打ったタップと結果から毎回計算する
  const [check, setCheck] = useState<Check | null>(null);
  const job = useCheckJob(liveId, project.id, (vocal, taps) => setCheck({ vocal, taps }));
  const correction = useMemo(
    () => (check && project.lyrics ? correctTaps(project.lyrics, project.taps ?? {}, check.vocal) : null),
    [check, project.lyrics, project.taps],
  );
  // 補正後のタップから作った確定値。タイムラインと「補正・確定」の両方が、反映済みかの判定に使う
  const created = useMemo(
    () => (correction && project.lyrics ? timingsFromTaps(project.lyrics, correction.taps) : null),
    [correction, project.lyrics],
  );
  const voice = useMemo<VoiceView | null>(
    () => (check && correction && created ? { vocal: check.vocal, correction, created: created.timings } : null),
    [check, correction, created],
  );

  const step = (move: typeof undo) => {
    const result = move(history, snapshotOf(project));
    if (!result) return;
    setHistory(result.history);
    commit(result.value);
  };

  // 照明タブでは、元に戻す・やり直しは照明の編集に作用する
  const undoEdit = () => (tab === "lighting" ? lightingDraft.undo() : step(undo));
  const redoEdit = () => (tab === "lighting" ? lightingDraft.redo() : step(redo));

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const remember = () => {
      playStartRef.current = audio.currentTime;
    };
    audio.addEventListener("play", remember);
    return () => audio.removeEventListener("play", remember);
  }, []);

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      audio.play();
      return;
    }
    audio.pause();
    if (returnOnPause) audio.currentTime = playStartRef.current;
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
      if (isTypingTarget(e)) return;
      // Space は、押した直後のボタンにフォーカスが残っていても、再生・一時停止にする
      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
        return;
      }
      if (tab === "lighting" && lightingDraft.onKey(e)) {
        e.preventDefault();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redoEdit();
        else undoEdit();
        return;
      }
      const action = transportAction(e);
      if (!action) return;
      // ←/→ でページがスクロールしないように
      e.preventDefault();
      if (action.type === "seek") seekBy(action.sec);
      else changeRate(action.rate);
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
  const hasLyrics = !!project.lyrics;
  const hasTaps = Object.keys(project.taps ?? {}).length > 0;
  const blocked: Partial<Record<EditorTab, string>> = {
    annotate: "歌詞を取り込むと開けます",
    check: "歌詞タップを 1 件以上打つと開けます",
    video: "歌詞タップを 1 件以上打つと開けます",
  };
  // リリックビデオ・モデルビデオは、音源があれば開ける（Editor は音源があるときだけ出る）
  const openable: Record<EditorTab, boolean> = {
    general: true,
    lyrics: true,
    annotate: hasLyrics,
    check: hasTaps,
    video: !!ready,
    lyricVideo: true,
    motionVideo: true,
    lighting: true,
  };
  // URL で、まだ開けないページ（歌詞がない・確定値がないなど）を指していたら、最初のページへ戻す
  const allowed = openable[tab];
  useEffect(() => {
    if (!allowed) onTabChange("lyrics", { replace: true });
  });
  const group = TAB_GROUPS.find((g) => g.pages.includes(tab))!;
  // 次にやること。TextAlive から取り込んだ歌詞は、確定値が最初からある。テキストの歌詞は、歌詞タップを打つと確定値ができる
  const nextStep = !hasLyrics ? blocked.annotate : !ready ? blocked.video : null;
  const changeTab = (next: EditorTab) => {
    onTabChange(next);
    setTapPhrase(null);
  };

  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column" }}>
      <audio ref={audioRef} src={api.audioUrl(liveId, project.id)} preload="auto" />
      <TransportBar
        audioRef={audioRef}
        durationMs={project.audio!.durationMs}
        rate={rate}
        onRate={changeRate}
        onSeek={seekBy}
        returnOnPause={returnOnPause}
        onReturnOnPause={setReturnOnPause}
        canUndo={tab === "lighting" ? lightingDraft.canUndo : history.past.length > 0}
        canRedo={tab === "lighting" ? lightingDraft.canRedo : history.future.length > 0}
        onUndo={undoEdit}
        onRedo={redoEdit}
      />
      {/* 歌詞や確定値がなくても、波形と照明は見られるので常に出す。照明を編集できるのは照明タブだけ */}
      <Timeline
        project={project}
        update={update}
        playFrom={playFrom}
        audioRef={audioRef}
        selection={selection}
        onSelect={setSelection}
        voice={voice}
        lighting={lightingDraft}
        editingLighting={tab === "lighting"}
        videos={videos}
      />

      {/* 上の段。作業の順に並べる。開けるページがないタブは、無効にして理由を出す */}
      <Tabs
        value={group.id}
        onChange={(next) => {
          // 開いているタブをもう一度押したときは、下の段で選んでいるページのままにする
          if (next === group.id) return;
          const pages = TAB_GROUPS.find((g) => g.id === next)!.pages;
          changeTab(pages.find((page) => openable[page])!);
        }}
      >
        <Tabs.List px="md">
          {TAB_GROUPS.map((g) => {
            const disabled = !g.pages.some((page) => openable[page]);
            return (
              <Tabs.Tab key={g.id} value={g.id} leftSection={<g.icon size={16} />} disabled={disabled} title={disabled ? blocked[g.pages[0]] : undefined}>
                {g.label}
              </Tabs.Tab>
            );
          })}
          {nextStep && (
            <Text size="xs" c="dimmed" ml="auto" style={{ alignSelf: "center" }}>
              {nextStep}
            </Text>
          )}
        </Tabs.List>
      </Tabs>
      <Tabs
        value={tab}
        onChange={(next) => changeTab(next as EditorTab)}
        variant="pills"
        keepMounted={false}
        style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}
      >
        {/* 下の段。上の段と見分けやすいように pills にする。ページが 1 つだけのタブでは出さない */}
        {group.pages.length > 1 && (
          <Tabs.List px="md" pt="xs">
            {group.pages.map((page) => (
              <Tabs.Tab key={page} value={page} disabled={!openable[page]} title={openable[page] ? undefined : blocked[page]}>
                {PAGE_LABELS[page]}
              </Tabs.Tab>
            ))}
          </Tabs.List>
        )}
        <Tabs.Panel value="general" p="md" style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
          <Stack gap="lg">
            {general}
            <Divider />
            <BeatSettings draft={lightingDraft} />
          </Stack>
        </Tabs.Panel>
        <Tabs.Panel value="lyrics" p="md" style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
          <LyricsPanel project={project} update={update} playFrom={playFrom} undo={undoEdit} canUndo={history.past.length > 0} />
        </Tabs.Panel>
        {project.lyrics && (
          <Tabs.Panel value="annotate" p="md" style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
            <Annotator project={project} update={update} playFrom={playFrom} audioRef={audioRef} initialPhrase={tapPhrase} />
          </Tabs.Panel>
        )}
        <Tabs.Panel value="check" p="md" style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
          <CheckPanel
            project={project}
            update={update}
            job={job}
            check={check}
            correction={correction}
            created={created}
            selection={selection}
            onSelect={setSelection}
            playFrom={playFrom}
            onTap={(phrase) => {
              setTapPhrase(phrase);
              onTabChange("annotate");
            }}
          />
        </Tabs.Panel>
        {ready && (
          <Tabs.Panel value="video" p="md" style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
            <VideoPanel project={project} update={update} audioRef={audioRef} />
          </Tabs.Panel>
        )}
        <Tabs.Panel value="lyricVideo" p="md" style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
          <VersionTab kind="lyric" project={project} videos={videos} audioRef={audioRef} />
        </Tabs.Panel>
        <Tabs.Panel value="motionVideo" p="md" style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
          <VersionTab kind="motion" project={project} videos={videos} audioRef={audioRef} />
        </Tabs.Panel>
        <Tabs.Panel value="lighting" p="md" style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
          <LightingEditor draft={lightingDraft} project={project} audioRef={audioRef} videos={videos} />
        </Tabs.Panel>
      </Tabs>
    </div>
  );
}
