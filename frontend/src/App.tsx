import { useEffect, useState } from "react";
import { api, type Project, type ProjectSummary } from "./api";
import { Annotator } from "./Annotator";

export function App() {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [project, setProject] = useState<Project | null>(null);

  useEffect(() => {
    api.listProjects().then(setProjects);
  }, []);

  const create = async () => {
    const name = window.prompt("プロジェクト名");
    if (!name) return;
    setProject(await api.createProject(name));
    setProjects(await api.listProjects());
  };

  const pickAudio = async (file: File) => {
    if (!project) return;
    setProject(await api.uploadAudio(project.id, file));
  };

  return (
    <main style={{ fontFamily: "sans-serif", padding: 16, maxWidth: 800 }}>
      <h1>TextAlive Local Editor</h1>
      <section>
        <button onClick={create}>新規プロジェクト</button>
        <select
          value={project?.id ?? ""}
          onChange={async (e) => e.target.value && setProject(await api.getProject(e.target.value))}
        >
          <option value="">プロジェクトを開く</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </section>
      {project && (
        <section>
          <h2>{project.name}</h2>
          <label>
            音源（音声ファイルのみ）:{" "}
            <input
              type="file"
              accept="audio/*"
              onChange={(e) => e.target.files?.[0] && pickAudio(e.target.files[0])}
            />
          </label>
          {project.audio && (
            <>
              <p>
                {project.audio.originalName}（{(project.audio.durationMs / 1000).toFixed(1)}秒）
              </p>
              <Annotator project={project} onChange={setProject} key={project.id + project.audio.sha256} />
            </>
          )}
        </section>
      )}
    </main>
  );
}
