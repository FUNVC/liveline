import { ActionIcon, Anchor, FileButton, Group, NativeSelect, Stack, Table, Text } from "@mantine/core";
import { IconUpload } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import type { AssetVersion, LightingVersion, Live, LyricVersion, MotionVersion, ProjectSummary, SetlistItem } from "@textalive/shared";
import { api, type Project } from "../shared/api";
import { formatDateTime, formatTime } from "../shared/format";
import { notifyError } from "../shared/notify";
import { sceneHash } from "../video/hash";
import { buildScene } from "../video/scene";
import { lyricMismatches, motionDurationDiffers } from "./status";

type Song = {
  project: Project;
  versions: AssetVersion[];
  // いまの歌詞とタイミングのハッシュ。確定値がなければ null
  sceneHash: string | null;
};

async function loadSong(liveId: string, id: string): Promise<Song> {
  const [project, versions] = await Promise.all([api.getProject(liveId, id), api.listVersions(liveId, id)]);
  const { lyrics, timings } = project;
  const hash = lyrics && timings ? await sceneHash(buildScene(lyrics, timings.confirmed, project.chorusSections ?? [], project.alignment)) : null;
  return { project, versions, sceneHash: hash };
}

const isLyric = (v: AssetVersion): v is LyricVersion => v.kind === "lyric";
const isMotion = (v: AssetVersion): v is MotionVersion => v.kind === "motion";
const isLighting = (v: AssetVersion): v is LightingVersion => v.kind === "lighting";

const describeVideo = (v: LyricVersion | MotionVersion) => `${v.name}（${formatDateTime(v.createdAt)}、${v.width}×${v.height} ${v.fps}fps）`;
const describeLighting = (v: LightingVersion) => `${v.name}（${formatDateTime(v.createdAt)}）`;

export function VersionsPanel({
  live,
  songs: songList,
  locked,
  onSave,
}: {
  live: Live;
  songs: ProjectSummary[];
  // 本番再生中は使用バージョンを変えられない
  locked: boolean;
  onSave: (patch: Partial<Live>) => void;
}) {
  const [songs, setSongs] = useState<ReadonlyMap<string, Song>>(new Map());

  const songIds = [...new Set(live.setlist.map((item) => item.songId))];
  const missing = songIds.filter((id) => !songs.has(id));
  useEffect(() => {
    for (const id of missing) {
      loadSong(live.id, id)
        .then((song) => setSongs((all) => new Map(all).set(id, song)))
        .catch(notifyError);
    }
  }, [missing.join()]);

  const updateItem = (id: string, patch: Partial<SetlistItem>) =>
    onSave({ setlist: live.setlist.map((item) => (item.id === id ? { ...item, ...patch } : item)) });

  const registerMotion = async (item: SetlistItem, file: File | null) => {
    if (!file) return;
    try {
      const version = await api.uploadMotion(live.id, item.songId, file);
      setSongs((all) => {
        const song = all.get(item.songId);
        return song ? new Map(all).set(item.songId, { ...song, versions: [...song.versions, version] }) : all;
      });
    } catch (e) {
      notifyError(e);
    }
  };

  return (
    <Stack gap="md">
      <Text size="sm" c="dimmed">
        ライブで使う素材のバージョンを、曲ごとに選びます。新しいバージョンを登録しても、選んだバージョンは自動では変わりません。
        リリック映像のバージョンは、「映像」タブの書き出しで登録されます。照明の演出は選ばなくても再生でき、その曲は消灯します。曲の追加・並べ替えは「セットリスト」で行います。
        {locked ? " 本番再生中は選び直せません。一時停止してから変更してください。" : " 変更すると、一時停止中の再生は待機に戻ります。"}
      </Text>
      <Table verticalSpacing="sm">
        <Table.Thead>
          <Table.Tr>
            <Table.Th w="20%">曲</Table.Th>
            <Table.Th>リリック映像</Table.Th>
            <Table.Th>モーション映像</Table.Th>
            <Table.Th>照明の演出</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {live.setlist.map((item, index) => {
            const song = songs.get(item.songId);
            const lyrics = song?.versions.filter(isLyric) ?? [];
            const motions = song?.versions.filter(isMotion) ?? [];
            const lightings = song?.versions.filter(isLighting) ?? [];
            const lyric = lyrics.find((v) => v.id === item.lyricVersionId);
            const motion = motions.find((v) => v.id === item.motionVersionId);
            const lighting = lightings.find((v) => v.id === item.lightingVersionId);
            const mismatches = lyric && song ? lyricMismatches(lyric, { audioSha256: song.project.audio?.sha256 ?? null, sceneHash: song.sceneHash }) : [];
            return (
              <Table.Tr key={item.id}>
                <Table.Td>
                  <Text size="sm">
                    {index + 1}. {song?.project.name ?? songList.find((s) => s.id === item.songId)?.name}
                  </Text>
                  {song?.project.audio && (
                    <Text size="xs" c="dimmed">
                      {formatTime(song.project.audio.durationMs)}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>
                  <VersionSelect
                    disabled={locked}
                    versions={lyrics}
                    selected={item.lyricVersionId}
                    onSelect={(id) => updateItem(item.id, { lyricVersionId: id })}
                    describe={describeVideo}
                    previewUrl={(id) => api.versionVideoUrl(live.id, item.songId, id)}
                  />
                  {mismatches.map((reason) => (
                    <Text key={reason} size="xs" c="yellow">
                      {reason}
                    </Text>
                  ))}
                </Table.Td>
                <Table.Td>
                  <Group gap="xs" align="flex-start" wrap="nowrap">
                    <div style={{ flex: 1 }}>
                      <VersionSelect
                        disabled={locked}
                        versions={motions}
                        selected={item.motionVersionId}
                        onSelect={(id) => updateItem(item.id, { motionVersionId: id })}
                        describe={describeVideo}
                        previewUrl={(id) => api.versionVideoUrl(live.id, item.songId, id)}
                      />
                      {motion && song?.project.audio && motionDurationDiffers(motion, song.project.audio.durationMs) && (
                        <Text size="xs" c="yellow">
                          動画の尺（{formatTime(motion.durationMs)}）が曲の尺と違います
                        </Text>
                      )}
                    </div>
                    <FileButton accept="video/mp4,video/quicktime,video/webm" onChange={(file) => registerMotion(item, file)}>
                      {(props) => (
                        <ActionIcon {...props} variant="light" size="lg" title="モーション映像を新しいバージョンとして登録">
                          <IconUpload size={16} />
                        </ActionIcon>
                      )}
                    </FileButton>
                  </Group>
                </Table.Td>
                <Table.Td>
                  <VersionSelect
                    disabled={locked}
                    versions={lightings}
                    selected={item.lightingVersionId}
                    onSelect={(id) => updateItem(item.id, { lightingVersionId: id })}
                    describe={describeLighting}
                    unselectedLabel="未選択（消灯）"
                  />
                  {lighting && song?.project.audio && lighting.audioSha256 !== song.project.audio.sha256 && (
                    <Text size="xs" c="yellow">
                      拍を検出した音源と、いまの音源が違います
                    </Text>
                  )}
                </Table.Td>
              </Table.Tr>
            );
          })}
        </Table.Tbody>
      </Table>
    </Stack>
  );
}

function VersionSelect<T extends AssetVersion>({
  disabled,
  versions,
  selected,
  onSelect,
  describe,
  previewUrl,
  unselectedLabel = "未選択",
}: {
  disabled: boolean;
  versions: T[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  describe: (version: T) => string;
  // 内容を確かめるためのリンク先。映像だけが持つ
  previewUrl?: (id: string) => string;
  unselectedLabel?: string;
}) {
  const newest = versions[versions.length - 1];
  return (
    <>
      <NativeSelect
        size="xs"
        disabled={disabled}
        value={selected ?? ""}
        data={[
          { value: "", label: versions.length === 0 ? "バージョンがありません" : unselectedLabel },
          ...[...versions].reverse().map((v) => ({ value: v.id, label: describe(v) })),
        ]}
        onChange={(e) => onSelect(e.currentTarget.value || null)}
      />
      <Group gap="xs">
        {selected && previewUrl && (
          <Anchor size="xs" href={previewUrl(selected)} target="_blank">
            再生
          </Anchor>
        )}
        {selected && newest && selected !== newest.id && (
          <Text size="xs" c="dimmed">
            より新しいバージョンがあります
          </Text>
        )}
      </Group>
    </>
  );
}
