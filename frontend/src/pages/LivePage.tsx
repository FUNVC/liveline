import { Anchor, Stack, Tabs, Text } from "@mantine/core";
import { IconBulb, IconMusic, IconPlayerPlay, IconSettings } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router";
import type { Live, ProjectSummary } from "@liveline/shared";
import { usePageTitle } from "../pageTitle";
import { engine, useEngine } from "../playback/engine";
import { LivePlayback } from "../playback/LivePlayback";
import { PlaybackPanel } from "../playback/PlaybackPanel";
import { LIVE_TABS, livePath, type LiveTab } from "../routes";
import { api, saveLiveInOrder } from "../shared/api";
import { notifyError } from "../shared/notify";
import { SetlistPanel } from "../setlist/SetlistPanel";
import { LiveSettingsForm } from "../setlist/LiveSettingsForm";
import { PackageExport } from "../setlist/PackageExport";
import { LightingProfile } from "../lighting/LightingProfile";

export function LivePage() {
  const { liveId = "", tab } = useParams();
  const navigate = useNavigate();
  const { live: playingLive, session } = useEngine();
  const playing = session.status === "playing";
  const [live, setLiveState] = useState<Live | null>(null);
  // 画面に出している内容。保存を待たずに変更を反映するので、続けて変えたときは前の変更の上に次の変更を重ねる
  const latest = useRef<Live | null>(null);
  const setLive = (next: Live | null) => {
    latest.current = next;
    setLiveState(next);
  };
  const [songs, setSongs] = useState<ProjectSummary[]>([]);
  const [notFound, setNotFound] = useState(false);
  // ページを開いたときに読み込んだライブ。編集で差し替えた live と見分ける
  const opened = useRef<Live | null>(null);

  usePageTitle("ライブ", live?.name ?? null);

  // 再生中は、再生しているライブの内容を差し替えない
  const otherPlaying = playing && playingLive !== null && playingLive.id !== liveId;

  useEffect(() => {
    if (otherPlaying) return;
    let cancelled = false;
    setLive(null);
    setNotFound(false);
    api
      .getLive(liveId)
      .then((loaded) => {
        if (cancelled) return;
        opened.current = loaded;
        setLive(loaded);
      })
      .catch((e) => {
        if (cancelled) return;
        setNotFound(true);
        notifyError(e);
      });
    api.listSongs(liveId).then(setSongs).catch(notifyError);
    return () => {
      cancelled = true;
    };
  }, [liveId, otherPlaying]);

  // 再生はこのページの表示から独立して動く（engine はモジュールで 1 つ）。ページを離れても、ライブは engine に残す。
  // ページを開いただけで engine が同じライブを持っていれば、再生計画を読み直さない（曲ページと同じ扱い）
  useEffect(() => {
    if (!live || (live === opened.current && engine.getSnapshot().live?.id === live.id)) return;
    void engine.setLive(live);
  }, [live]);

  // 保存が終わるまで待てるよう Promise を返す（成功したかどうか）。失敗したときは通知して、画面をサーバーの内容に戻す。
  // 戻すための読み込みも列に入れ、あとに続く保存より先にサーバーを読まないようにする
  const saveLive = async (patch: Partial<Live>) => {
    if (!latest.current) return false;
    const next = { ...latest.current, ...patch };
    setLive(next);
    try {
      await saveLiveInOrder(() => api.saveLive(next));
      return true;
    } catch (e) {
      notifyError(e);
      const saved = await saveLiveInOrder(() => api.getLive(next.id)).catch(notifyError);
      if (saved && latest.current?.id === saved.id) setLive(saved);
      return false;
    }
  };

  // 画像は専用の API で保存する。応答のうち画像だけを取り込み、保存待ちのほかの変更を巻き戻さない
  const setImages = (saved: Live) => {
    if (latest.current?.id !== saved.id) return;
    setLive({ ...latest.current, settings: { ...latest.current.settings, images: saved.settings.images } });
  };

  if (!LIVE_TABS.includes(tab as LiveTab)) return <Navigate to={livePath(liveId)} replace />;
  if (otherPlaying) {
    return (
      <Stack p="md" gap="xs">
        <Text>別のライブ「{playingLive.name}」を再生中です。一時停止または停止してから開いてください。</Text>
        <Anchor component={Link} to={livePath(playingLive.id, "playback")}>
          再生中のライブへ戻る
        </Anchor>
      </Stack>
    );
  }
  if (notFound) return <Text p="md" c="dimmed">ライブが見つかりません。</Text>;
  if (!live) return null;

  return (
    <Tabs
      value={tab}
      onChange={(next) => next && navigate(livePath(liveId, next as LiveTab))}
      style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}
    >
      <Tabs.List px="md">
        <Tabs.Tab value="setlist" leftSection={<IconMusic size={16} />}>
          セットリスト
        </Tabs.Tab>
        <Tabs.Tab value="settings" leftSection={<IconSettings size={16} />}>
          基本設定
        </Tabs.Tab>
        <Tabs.Tab value="lighting" leftSection={<IconBulb size={16} />}>
          照明設定
        </Tabs.Tab>
        <Tabs.Tab value="playback" leftSection={<IconPlayerPlay size={16} />}>
          再生設定
        </Tabs.Tab>
      </Tabs.List>
      <Tabs.Panel value="setlist" p="md" style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
        <Stack gap="lg">
          <LivePlayback />
          <SetlistPanel live={live} songs={songs} locked={playing} onSave={saveLive} />
        </Stack>
      </Tabs.Panel>
      <Tabs.Panel value="lighting" p="md" style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
        <LightingProfile />
      </Tabs.Panel>
      <Tabs.Panel value="settings" p="md" style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
        <Stack gap="lg">
          <LiveSettingsForm live={live} locked={playing} onSave={saveLive} onChange={setImages} />
          <PackageExport live={live} locked={playing} />
        </Stack>
      </Tabs.Panel>
      {/* 再生は操作と状態の表示だけ。再生そのものは engine が行う */}
      <Tabs.Panel value="playback" p="md" style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
        <PlaybackPanel />
      </Tabs.Panel>
    </Tabs>
  );
}
