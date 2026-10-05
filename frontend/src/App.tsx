import { ActionIcon, Anchor, Group, Text, Title } from "@mantine/core";
import { IconArrowLeft, IconSettings } from "@tabler/icons-react";
import { useEffect } from "react";
import { Link, Navigate, Route, Routes, useLocation, useParams } from "react-router";
import { runningCheckCount } from "./editor/useCheckJob";
import { engine, useEngine } from "./playback/engine";
import { HomePage } from "./pages/HomePage";
import { PageTitleProvider } from "./pageTitle";
import { LivePage } from "./pages/LivePage";
import { SongPage } from "./pages/SongPage";
import { livePath, SETTINGS_PATH, songPath } from "./routes";
import { SettingsPage } from "./pages/SettingsPage";
import { runningExportCount, useRunningExports } from "./video/exportJobs";

const RedirectToLive = () => <Navigate to={livePath(useParams().liveId ?? "")} replace />;
const RedirectToSong = () => <Navigate to={songPath(useParams().songId ?? "")} replace />;

export function App() {
  const exporting = useRunningExports();
  const { live: playingLive, session } = useEngine();
  const atHome = useLocation().pathname === "/";

  useEffect(() => {
    engine.setBusyReason(() => {
      if (runningExportCount() > 0) return "動画を書き出し中です。完了または取り消してから始めてください";
      if (runningCheckCount() > 0) return "歌声の確認（AI 解析）が動いています。完了または取り消してから始めてください";
      return null;
    });
  }, []);

  return (
    <PageTitleProvider>
      {(title) => (
        <div style={{ height: "100vh", display: "flex", flexDirection: "column" }}>
          <Group px="md" py="xs" gap="md" style={{ borderBottom: "1px solid var(--mantine-color-dark-4)" }}>
            {!atHome && (
              <ActionIcon component={Link} to="/" variant="subtle" title="ホームへ戻る" aria-label="ホームへ戻る">
                <IconArrowLeft size={18} />
              </ActionIcon>
            )}
            <Anchor component={Link} to="/" underline="never" c="inherit">
              <Title order={4}>TextAlive Local Editor</Title>
            </Anchor>
            {title && (
              <Group gap="xs">
                <Text c="dimmed">/</Text>
                <Text size="xs" c="dimmed">
                  {title.kind}
                </Text>
                <Text fw={600}>{title.name}</Text>
              </Group>
            )}
            {/* 再生はページを離れても続くので、どこからでも再生中のライブへ戻れるようにする */}
            {playingLive && session.status === "playing" && (
              <Anchor component={Link} to={livePath(playingLive.id, "playback")} size="sm">
                再生中: {playingLive.name}
              </Anchor>
            )}
            <ActionIcon component={Link} to={SETTINGS_PATH} variant="subtle" ml="auto" title="設定" aria-label="設定">
              <IconSettings size={18} />
            </ActionIcon>
            {exporting.map((job) => (
              <Text key={job.projectId} size="xs" c="dimmed">
                書き出し中: {job.projectName}
                {job.progress && `（${job.progress.segment} / ${job.progress.segments} 区間）`}
              </Text>
            ))}
          </Group>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/lives/:liveId" element={<RedirectToLive />} />
            <Route path="/lives/:liveId/:tab" element={<LivePage />} />
            <Route path="/songs/:songId" element={<RedirectToSong />} />
            <Route path="/songs/:songId/:tab" element={<SongPage />} />
            <Route path={SETTINGS_PATH} element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </div>
      )}
    </PageTitleProvider>
  );
}
