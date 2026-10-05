import { ActionIcon, Anchor, FileButton, Group, NativeSelect, Table, Text } from "@mantine/core";
import { IconUpload } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { LATEST_VERSION, resolveVersion, type AssetVersion, type LightingVersion, type LyricVersion, type MotionVersion, type SetlistItem } from "@textalive/shared";
import { api, type Project } from "../shared/api";
import { formatDateTime, formatTime } from "../shared/format";
import { notifyError } from "../shared/notify";
import { sceneHash } from "../video/hash";
import { buildScene } from "../video/scene";
import { lyricMismatches, motionDurationDiffers } from "./status";

export type Song = {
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

// セットリストの曲ごとの、素材バージョンと曲の情報を読み込む
export function useSongs(liveId: string, setlist: SetlistItem[]) {
  const [songs, setSongs] = useState<ReadonlyMap<string, Song>>(new Map());

  const missing = [...new Set(setlist.map((item) => item.songId))].filter((id) => !songs.has(id));
  useEffect(() => {
    for (const id of missing) {
      loadSong(liveId, id)
        .then((song) => setSongs((all) => new Map(all).set(id, song)))
        .catch(notifyError);
    }
  }, [missing.join()]);

  const registerMotion = async (songId: string, file: File | null) => {
    if (!file) return;
    try {
      const version = await api.uploadMotion(liveId, songId, file);
      setSongs((all) => {
        const song = all.get(songId);
        return song ? new Map(all).set(songId, { ...song, versions: [...song.versions, version] }) : all;
      });
    } catch (e) {
      notifyError(e);
    }
  };

  return { songs, registerMotion };
}

// セットリストの 1 行ぶんの、リリック映像・モーション映像・照明の演出の 3 列
export function VersionCells({
  liveId,
  item,
  song,
  locked,
  onUpdate,
  onRegisterMotion,
}: {
  liveId: string;
  item: SetlistItem;
  song: Song | undefined;
  locked: boolean;
  onUpdate: (patch: Partial<SetlistItem>) => void;
  onRegisterMotion: (file: File | null) => void;
}) {
  const lyrics = song?.versions.filter(isLyric) ?? [];
  const motions = song?.versions.filter(isMotion) ?? [];
  const lightings = song?.versions.filter(isLighting) ?? [];
  const ledger = song?.versions ?? [];
  const lyric = resolveVersion(ledger, "lyric", item.lyricVersionId);
  const motion = resolveVersion(ledger, "motion", item.motionVersionId);
  const lighting = resolveVersion(ledger, "lighting", item.lightingVersionId);
  const mismatches = lyric && song ? lyricMismatches(lyric, { audioSha256: song.project.audio?.sha256 ?? null, sceneHash: song.sceneHash }) : [];
  return (
    <>
      <Table.Td>
        <VersionSelect
          disabled={locked}
          versions={lyrics}
          selected={item.lyricVersionId}
          onSelect={(id) => onUpdate({ lyricVersionId: id })}
          describe={describeVideo}
          previewUrl={(id) => api.versionVideoUrl(liveId, item.songId, id)}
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
              onSelect={(id) => onUpdate({ motionVersionId: id })}
              describe={describeVideo}
              previewUrl={(id) => api.versionVideoUrl(liveId, item.songId, id)}
            />
            {motion && song?.project.audio && motionDurationDiffers(motion, song.project.audio.durationMs) && (
              <Text size="xs" c="yellow">
                動画の尺（{formatTime(motion.durationMs)}）が曲の尺と違います
              </Text>
            )}
          </div>
          <FileButton accept="video/mp4,video/quicktime,video/webm" onChange={onRegisterMotion}>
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
          onSelect={(id) => onUpdate({ lightingVersionId: id })}
          describe={describeLighting}
          unselectedLabel="未選択（消灯）"
        />
        {lighting && song?.project.audio && lighting.audioSha256 !== song.project.audio.sha256 && (
          <Text size="xs" c="yellow">
            拍を検出した音源と、いまの音源が違います
          </Text>
        )}
      </Table.Td>
    </>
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
  // 再生リンクは、最新を選んでいるときも実際に使うバージョンを指す
  const shown = selected === LATEST_VERSION ? newest : versions.find((v) => v.id === selected);
  return (
    <>
      <NativeSelect
        size="xs"
        disabled={disabled}
        value={selected ?? ""}
        data={[
          { value: "", label: versions.length === 0 ? "バージョンがありません" : unselectedLabel },
          ...(newest ? [{ value: LATEST_VERSION, label: `最新（${describe(newest)}）` }] : []),
          ...[...versions].reverse().map((v) => ({ value: v.id, label: describe(v) })),
        ]}
        onChange={(e) => onSelect(e.currentTarget.value || null)}
      />
      <Group gap="xs">
        {shown && previewUrl && (
          <Anchor size="xs" href={previewUrl(shown.id)} target="_blank">
            再生
          </Anchor>
        )}
        {selected && selected !== LATEST_VERSION && newest && selected !== newest.id && (
          <Text size="xs" c="dimmed">
            より新しいバージョンがあります
          </Text>
        )}
      </Group>
    </>
  );
}
