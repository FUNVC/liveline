import { ActionIcon, Anchor, Button, FileButton, Group, NativeSelect, Stack, Table, Text } from "@mantine/core";
import { IconTrash, IconUpload } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import type { AssetVersion, Live, LyricVersion, MotionVersion, ProjectSummary, SetlistItem } from "@textalive/shared";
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

async function loadSong(id: string): Promise<Song> {
  const [project, versions] = await Promise.all([api.getProject(id), api.listVersions(id)]);
  const { lyrics, timings } = project;
  const hash = lyrics && timings ? await sceneHash(buildScene(lyrics, timings.confirmed, project.chorusSections ?? [], project.alignment)) : null;
  return { project, versions, sceneHash: hash };
}

const isLyric = (v: AssetVersion): v is LyricVersion => v.kind === "lyric";
const isMotion = (v: AssetVersion): v is MotionVersion => v.kind === "motion";

export function VersionsPanel({
  live,
  songs: songList,
  onChange,
}: {
  live: Live | null;
  songs: ProjectSummary[];
  onChange: (live: Live) => void;
}) {
  const [songs, setSongs] = useState<ReadonlyMap<string, Song>>(new Map());
  const [adding, setAdding] = useState<string | null>(null);

  const songIds = [...new Set(live?.setlist.map((item) => item.songId))];
  const missing = songIds.filter((id) => !songs.has(id));
  useEffect(() => {
    for (const id of missing) {
      loadSong(id)
        .then((song) => setSongs((all) => new Map(all).set(id, song)))
        .catch(notifyError);
    }
  }, [missing.join()]);

  if (!live) return <Text c="dimmed">ライブを選ぶか、新規に作成してください。</Text>;

  const save = (patch: Partial<Live>) =>
    api
      .saveLive({ ...live, ...patch })
      .then(onChange)
      .catch(notifyError);

  const updateItem = (id: string, patch: Partial<SetlistItem>) =>
    save({ setlist: live.setlist.map((item) => (item.id === id ? { ...item, ...patch } : item)) });

  const addSong = () => {
    if (!adding) return;
    save({
      setlist: [...live.setlist, { id: crypto.randomUUID(), songId: adding, lyricVersionId: null, motionVersionId: null }],
    });
  };

  const registerMotion = async (item: SetlistItem, file: File | null) => {
    if (!file) return;
    try {
      const version = await api.uploadMotion(item.songId, file);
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
        リリック映像のバージョンは、「映像」タブの書き出しで登録されます。
      </Text>
      <Table verticalSpacing="sm">
        <Table.Thead>
          <Table.Tr>
            <Table.Th w="20%">曲</Table.Th>
            <Table.Th>リリック映像</Table.Th>
            <Table.Th>モーション映像</Table.Th>
            <Table.Th w={48} />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {live.setlist.map((item, index) => {
            const song = songs.get(item.songId);
            const lyrics = song?.versions.filter(isLyric) ?? [];
            const motions = song?.versions.filter(isMotion) ?? [];
            const lyric = lyrics.find((v) => v.id === item.lyricVersionId);
            const motion = motions.find((v) => v.id === item.motionVersionId);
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
                    versions={lyrics}
                    selected={item.lyricVersionId}
                    onSelect={(id) => updateItem(item.id, { lyricVersionId: id })}
                    videoUrl={(id) => api.versionVideoUrl(item.songId, id)}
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
                        versions={motions}
                        selected={item.motionVersionId}
                        onSelect={(id) => updateItem(item.id, { motionVersionId: id })}
                        videoUrl={(id) => api.versionVideoUrl(item.songId, id)}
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
                  <ActionIcon
                    variant="subtle"
                    color="red"
                    title="セットリストから外す"
                    onClick={() => save({ setlist: live.setlist.filter((i) => i.id !== item.id) })}
                  >
                    <IconTrash size={16} />
                  </ActionIcon>
                </Table.Td>
              </Table.Tr>
            );
          })}
        </Table.Tbody>
      </Table>
      <Group align="flex-end">
        <NativeSelect
          size="xs"
          w={280}
          label="曲を追加（同じ曲を複数回入れられます）"
          value={adding ?? ""}
          data={[{ value: "", label: "曲を選ぶ" }, ...songList.map((s) => ({ value: s.id, label: s.name }))]}
          onChange={(e) => setAdding(e.currentTarget.value || null)}
        />
        <Button size="xs" variant="light" disabled={!adding} onClick={addSong}>
          追加
        </Button>
      </Group>
    </Stack>
  );
}

function VersionSelect({
  versions,
  selected,
  onSelect,
  videoUrl,
}: {
  versions: AssetVersion[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  videoUrl: (id: string) => string;
}) {
  const newest = versions[versions.length - 1];
  return (
    <>
      <NativeSelect
        size="xs"
        value={selected ?? ""}
        data={[
          { value: "", label: versions.length === 0 ? "バージョンがありません" : "未選択" },
          ...[...versions].reverse().map((v) => ({
            value: v.id,
            label: `${v.name}（${formatDateTime(v.createdAt)}、${v.width}×${v.height} ${v.fps}fps）`,
          })),
        ]}
        onChange={(e) => onSelect(e.currentTarget.value || null)}
      />
      <Group gap="xs">
        {selected && (
          <Anchor size="xs" href={videoUrl(selected)} target="_blank">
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
