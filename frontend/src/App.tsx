import { Button, FileButton, Group, Select, Text, Title } from "@mantine/core";
import { useEffect, useState } from "react";
import type { ProjectSummary } from "@textalive/shared";
import { api, type Project } from "./shared/api";
import { Editor } from "./editor/Editor";
import { notifyError } from "./shared/notify";
import { useRunningExports } from "./video/exportJobs";

export function App() {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [project, setProject] = useState<Project | null>(null);
  const exporting = useRunningExports();

  useEffect(() => {
    api.listProjects().then(setProjects).catch(notifyError);
  }, []);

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
      <div style={{ flex: 1, minHeight: 0 }}>
        {project?.audio ? (
          <Editor project={project} onChange={setProject} key={project.id + project.audio.sha256} />
        ) : (
          <Text p="md" c="dimmed">
            {project ? "音源を選んでください（音声ファイルのみ）。" : "プロジェクトを開くか、新規に作成してください。"}
          </Text>
        )}
      </div>
    </div>
  );
}
