import { Button, FileButton, Group, Select, Tabs, Text, Title } from "@mantine/core";
import { useEffect, useState } from "react";
import type { Live, LiveSummary, ProjectSummary } from "@textalive/shared";
import { api, type Project } from "./shared/api";
import { Editor } from "./editor/Editor";
import { runningCheckCount } from "./editor/useCheckJob";
import { engine, useEngine } from "./playback/engine";
import { PlaybackPanel } from "./playback/PlaybackPanel";
import { SetlistPanel } from "./setlist/SetlistPanel";
import { notifications } from "@mantine/notifications";
import { notifyError } from "./shared/notify";
import { runningExportCount, useRunningExports } from "./video/exportJobs";
import { VersionsPanel } from "./versions/VersionsPanel";

export function App() {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [project, setProject] = useState<Project | null>(null);
  const [lives, setLives] = useState<LiveSummary[]>([]);
  const [live, setLive] = useState<Live | null>(null);
  const exporting = useRunningExports();
  // 本番再生中は、ライブの選び直し・曲順・素材バージョンを変えない
  const playing = useEngine().session.status === "playing";

  useEffect(() => {
    api.listProjects().then(setProjects).catch(notifyError);
    api.listLives().then(setLives).catch(notifyError);
    engine.setBusyReason(() => {
      if (runningExportCount() > 0) return "動画を書き出し中です。完了または取り消してから始めてください";
      if (runningCheckCount() > 0) return "歌声の確認（AI 解析）が動いています。完了または取り消してから始めてください";
      return null;
    });
  }, []);

  useEffect(() => {
    void engine.setLive(live);
  }, [live]);

  const saveLive = (patch: Partial<Live>) => {
    if (!live) return;
    api
      .saveLive({ ...live, ...patch })
      .then(setLive)
      .catch(notifyError);
  };

  const create = async () => {
    const name = window.prompt("プロジェクト名");
    if (!name) return;
    try {
      setProject(await api.createProject(name));
      setProjects(await api.listProjects());
    } catch (e) {
      notifyError(e);
    }
  };

  const createLive = async () => {
    const name = window.prompt("ライブ名");
    if (!name) return;
    try {
      setLive(await api.createLive(name));
      setLives(await api.listLives());
    } catch (e) {
      notifyError(e);
    }
  };

  // 書き出した再生パッケージを、この workspace へ取り込んで開く
  const importPackage = async () => {
    const dir = await window.desktop?.chooseFolder();
    if (!dir) return;
    try {
      let result = await api.importPackage(dir, false);
      if (result.exists) {
        if (!window.confirm(`ライブ「${result.name}」はすでにあります。パッケージの内容で置き換えますか？`)) return;
        result = await api.importPackage(dir, true);
      }
      if (result.exists) return;
      setProjects(await api.listProjects());
      setLives(await api.listLives());
      setLive(await api.getLive(result.liveId));
      notifications.show({
        color: "green",
        title: "再生パッケージを読み込みました",
        message: `${result.name}（${result.songs} 曲、${result.files} ファイルをコピー、${(result.bytes / 1024 ** 3).toFixed(2)} GB）`,
        autoClose: false,
      });
    } catch (e) {
      notifyError(e);
    }
  };

  const pickAudio = async (file: File | null) => {
    if (!project || !file) return;
    try {
      setProject(await api.uploadAudio(project.id, file));
    } catch (e) {
      notifyError(e);
    }
  };

  return (
    <div style={{ height: "100vh", display: "flex", flexDirection: "column" }}>
      <Group px="md" py="xs" gap="md" style={{ borderBottom: "1px solid var(--mantine-color-dark-4)" }}>
        <Title order={4}>TextAlive Local Editor</Title>
        <Select
          size="xs"
          w={240}
          placeholder="プロジェクトを開く"
          data={projects.map((p) => ({ value: p.id, label: p.name }))}
          value={project?.id ?? null}
          onChange={async (id) => id && setProject(await api.getProject(id))}
        />
        <Button size="xs" variant="light" onClick={create}>
          新規プロジェクト
        </Button>
        <Select
          size="xs"
          w={200}
          disabled={playing}
          placeholder="ライブを開く"
          data={lives.map((l) => ({ value: l.id, label: l.name }))}
          value={live?.id ?? null}
          onChange={async (id) => id && setLive(await api.getLive(id))}
        />
        <Button size="xs" variant="light" disabled={playing} onClick={createLive}>
          新規ライブ
        </Button>
        {window.desktop && (
          <Button size="xs" variant="light" disabled={playing} onClick={importPackage}>
            再生パッケージを読み込む
          </Button>
        )}
        {project && (
          <>
            <FileButton accept="audio/*" onChange={pickAudio}>
              {(props) => (
                <Button size="xs" variant="light" {...props}>
                  音源を選ぶ
                </Button>
              )}
            </FileButton>
            <Text size="sm" c="dimmed">
              {project.name}
              {project.audio && `（${project.audio.originalName}、${(project.audio.durationMs / 1000).toFixed(1)} 秒）`}
            </Text>
          </>
        )}
        {exporting.map((job) => (
          <Text key={job.projectId} size="xs" c="dimmed" ml="auto">
            書き出し中: {job.projectName}
            {job.progress && `（${job.progress.segment} / ${job.progress.segments} 区間）`}
          </Text>
        ))}
      </Group>
      <Tabs defaultValue="production" style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
        <Tabs.List px="md">
          <Tabs.Tab value="setlist">セットリスト</Tabs.Tab>
          <Tabs.Tab value="production">歌詞・制作</Tabs.Tab>
          <Tabs.Tab value="versions">素材・バージョン</Tabs.Tab>
          <Tabs.Tab value="playback">通し確認・本番再生</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="setlist" p="md" style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
          <SetlistPanel live={live} songs={projects} locked={playing} onSave={saveLive} onChange={setLive} />
        </Tabs.Panel>
        {/* 制作側は切り替えても状態（元に戻す履歴・再生位置）を保つ。素材側は開くたびに最新の台帳を読む */}
        <Tabs.Panel value="production" keepMounted style={{ flex: 1, minHeight: 0 }}>
          {project?.audio ? (
            <Editor project={project} onChange={setProject} key={project.id + project.audio.sha256} />
          ) : (
            <Text p="md" c="dimmed">
              {project ? "音源を選んでください（音声ファイルのみ）。" : "プロジェクトを開くか、新規に作成してください。"}
            </Text>
          )}
        </Tabs.Panel>
        <Tabs.Panel value="versions" p="md" style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
          <VersionsPanel live={live} songs={projects} locked={playing} onSave={saveLive} />
        </Tabs.Panel>
        {/* 再生はタブの表示から独立して動く（engine はモジュールで 1 つ）。ここは操作と状態の表示だけ */}
        <Tabs.Panel value="playback" p="md" style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
          <PlaybackPanel />
        </Tabs.Panel>
      </Tabs>
    </div>
  );
}
