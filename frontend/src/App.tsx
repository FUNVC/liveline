import { ActionIcon, Anchor, Group, Text, Title } from "@mantine/core";
import { IconArrowLeft } from "@tabler/icons-react";
import { useEffect } from "react";
import { Link, Navigate, Route, Routes, useLocation, useMatch, useParams } from "react-router";
import { AiSetupDialog } from "./shared/aiSetup";
import { ErrorBoundary } from "./shared/ErrorBoundary";
import { adoptRunningCheck, checkRunning } from "./editor/useCheckJob";
import { engine, useEngine } from "./playback/engine";
import { HomePage } from "./pages/HomePage";
import { PageTitleProvider } from "./pageTitle";
import { LivePage } from "./pages/LivePage";
import { SongPage } from "./pages/SongPage";
import { livePath, songPath } from "./routes";
import { runningExportCount, useRunningExports } from "./video/exportJobs";

const RedirectToLive = () => <Navigate to={livePath(useParams().liveId ?? "")} replace />;
const RedirectToSong = () => {
  const { liveId = "", songId = "" } = useParams();
  return <Navigate to={songPath(liveId, songId)} replace />;
};

export function App() {
  const exporting = useRunningExports();
  const { live: playingLive, session } = useEngine();
  const { pathname } = useLocation();
  const atHome = pathname === "/";
  // 曲から戻るときは、曲を開く前にいたライブの画面に戻る。それ以外はホーム
  const songLiveId = useMatch("/lives/:liveId/songs/*")?.params.liveId;
  const backTo = songLiveId ? livePath(songLiveId) : "/";
  const backLabel = songLiveId ? "ライブへ戻る" : "ホームへ戻る";

  useEffect(() => {
    engine.setBusyReason(() => {
      if (runningExportCount() > 0) return "動画を書き出し中です。完了または取り消してから始めてください";
      if (checkRunning()) return "歌声の確認（AI 解析）が動いています。完了または取り消してから始めてください";
      return null;
    });
    adoptRunningCheck();
  }, []);

  return (
    <PageTitleProvider>
      {(title) => (
        <div style={{ height: "100vh", display: "flex", flexDirection: "column" }}>
          <Group px="md" py="xs" gap="md" style={{ borderBottom: "1px solid var(--mantine-color-dark-4)" }}>
            {!atHome && (
              <ActionIcon component={Link} to={backTo} variant="subtle" title={backLabel} aria-label={backLabel}>
                <IconArrowLeft size={18} />
              </ActionIcon>
            )}
            <Anchor component={Link} to="/" underline="never" c="inherit">
              <Title order={4}>Liveline</Title>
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
            {exporting.map((job) => (
              <Text key={job.projectId} size="xs" c="dimmed" ml="auto">
                書き出し中: {job.projectName}
                {job.progress && `（${job.progress.segment} / ${job.progress.segments} 区間）`}
              </Text>
            ))}
          </Group>
          {/* ページの中で描画が落ちても、ヘッダー（「再生中」から再生の画面へ戻るリンク）は残す。ページを移ったら表示し直す */}
          <ErrorBoundary label="この画面" resetKey={pathname}>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/lives/:liveId" element={<RedirectToLive />} />
              <Route path="/lives/:liveId/:tab" element={<LivePage />} />
              <Route path="/lives/:liveId/songs/:songId" element={<RedirectToSong />} />
              <Route path="/lives/:liveId/songs/:songId/:tab" element={<SongPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </ErrorBoundary>
          <AiSetupDialog />
        </div>
      )}
    </PageTitleProvider>
  );
}
