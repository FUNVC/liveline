import { Button, FileButton, Group, Text } from "@mantine/core";
import { useEffect, useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router";
import { Editor, EDITOR_TABS, type EditorTab } from "../editor/Editor";
import { usePageTitle } from "../pageTitle";
import { songPath } from "../routes";
import { api, type Project } from "../shared/api";
import { notifyError } from "../shared/notify";

export function SongPage() {
  const { songId = "", tab } = useParams();
  const navigate = useNavigate();
  const [song, setSong] = useState<Project | null>(null);
  const [notFound, setNotFound] = useState(false);

  usePageTitle("楽曲", song?.name ?? null);

  useEffect(() => {
    let cancelled = false;
    setSong(null);
    setNotFound(false);
    api
      .getProject(songId)
      .then((loaded) => !cancelled && setSong(loaded))
      .catch((e) => {
        if (cancelled) return;
        setNotFound(true);
        notifyError(e);
      });
    return () => {
      cancelled = true;
    };
  }, [songId]);

  const pickAudio = async (file: File | null) => {
    if (!song || !file) return;
    try {
      setSong(await api.uploadAudio(song.id, file));
    } catch (e) {
      notifyError(e);
    }
  };

  if (!EDITOR_TABS.includes(tab as EditorTab)) return <Navigate to={songPath(songId)} replace />;
  if (notFound) return <Text p="md" c="dimmed">楽曲が見つかりません。</Text>;
  if (!song) return null;

  return (
    <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
      <Group px="md" py="xs" gap="md">
        <FileButton accept="audio/*" onChange={pickAudio}>
          {(props) => (
            <Button size="xs" variant="light" {...props}>
              音源を選ぶ
            </Button>
          )}
        </FileButton>
        {song.audio && (
          <Text size="sm" c="dimmed">
            {song.audio.originalName}、{(song.audio.durationMs / 1000).toFixed(1)} 秒
          </Text>
        )}
      </Group>
      <div style={{ flex: 1, minHeight: 0 }}>
        {song.audio ? (
          <Editor
            project={song}
            tab={tab as EditorTab}
            onTabChange={(next, options) => navigate(songPath(song.id, next), options)}
            onChange={setSong}
            key={song.id + song.audio.sha256}
          />
        ) : (
          <Text p="md" c="dimmed">
            音源を選んでください（音声ファイルのみ）。
          </Text>
        )}
      </div>
    </div>
  );
}
