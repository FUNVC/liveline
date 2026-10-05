import { Button, Divider, FileButton, Stack, Tabs, Text, Title } from "@mantine/core";
import { IconSettings } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router";
import { ExportPanel } from "../editor/ExportPanel";
import { Editor, EDITOR_TABS, type EditorTab } from "../editor/Editor";
import { usePageTitle } from "../pageTitle";
import { songPath } from "../routes";
import { engine, useEngine } from "../playback/engine";
import { api, type Project } from "../shared/api";
import { SongLiveContext } from "../shared/songLive";
import { notifyError } from "../shared/notify";

export function SongPage() {
  const { liveId = "" } = useParams();
  return (
    <SongLiveContext.Provider value={liveId}>
      <SongPageBody />
    </SongLiveContext.Provider>
  );
}

function SongPageBody() {
  const { liveId = "", songId = "", tab } = useParams();
  const navigate = useNavigate();
  const { live: playingLive, session } = useEngine();
  const [song, setSong] = useState<Project | null>(null);
  const [notFound, setNotFound] = useState(false);
  usePageTitle("楽曲", song?.name ?? null);

  useEffect(() => {
    let cancelled = false;
    setSong(null);
    setNotFound(false);
    api
      .getProject(liveId, songId)
      .then((loaded) => !cancelled && setSong(loaded))
      .catch((e) => {
        if (cancelled) return;
        setNotFound(true);
        notifyError(e);
      });
    return () => {
      cancelled = true;
    };
  }, [liveId, songId]);

  // 照明のプレビューは、この曲のライブの器具の設定で出す。ほかのライブを再生中は、そのライブを差し替えない
  const otherPlaying = session.status === "playing" && playingLive !== null && playingLive.id !== liveId;
  useEffect(() => {
    if (otherPlaying || engine.getSnapshot().live?.id === liveId) return;
    api
      .getLive(liveId)
      .then((live) => engine.setLive(live))
      .catch(notifyError);
  }, [liveId, otherPlaying]);

  const pickAudio = async (file: File | null) => {
    if (!song || !file) return;
    try {
      setSong(await api.uploadAudio(liveId, song.id, file));
    } catch (e) {
      notifyError(e);
    }
  };

  if (!EDITOR_TABS.includes(tab as EditorTab)) return <Navigate to={songPath(liveId, songId)} replace />;
  if (notFound) return <Text p="md" c="dimmed">楽曲が見つかりません。</Text>;
  if (!song) return null;

  const general = (
    <Stack gap="lg">
      <Stack gap="xs" align="flex-start">
        <Title order={5}>設定</Title>
        <FileButton accept="audio/*" onChange={pickAudio}>
          {(props) => (
            <Button size="xs" variant="light" {...props}>
              音源を選ぶ
            </Button>
          )}
        </FileButton>
        <Text size="sm" c="dimmed">
          {song.audio
            ? `${song.audio.originalName}、${(song.audio.durationMs / 1000).toFixed(1)} 秒`
            : "音源を選ぶと、歌詞などのタブが開きます（音声ファイルのみ）。"}
        </Text>
      </Stack>
      <Divider />
      <Stack gap="xs">
        <Title order={5}>歌詞タイミング出力</Title>
        <ExportPanel project={song} />
      </Stack>
    </Stack>
  );

  // 音源がないうちは、歌詞などの作業ができないので、「一般」だけを出す
  if (!song.audio) {
    if (tab !== "general") return <Navigate to={songPath(liveId, song.id, "general")} replace />;
    return (
      <Tabs value="general" style={{ flex: 1, minHeight: 0 }}>
        <Tabs.List px="md">
          <Tabs.Tab value="general" leftSection={<IconSettings size={16} />}>
            一般
          </Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="general" p="md">
          {general}
        </Tabs.Panel>
      </Tabs>
    );
  }

  return (
    <div style={{ flex: 1, minHeight: 0 }}>
      <Editor
        project={song}
        tab={tab as EditorTab}
        onTabChange={(next, options) => navigate(songPath(liveId, song.id, next), options)}
        onChange={setSong}
        general={general}
        key={song.id + song.audio.sha256}
      />
    </div>
  );
}
