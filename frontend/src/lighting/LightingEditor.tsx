// 照明タブ。選んだブロックの動作の編集と、バージョンの保存を扱う。ブロックを置く・動かす操作そのものは、タイムラインの照明の行で行う

import { Badge, Button, Group, NativeSelect, SegmentedControl, Stack, Text, TextInput, Title } from "@mantine/core";
import { CELLS_PER_BEAT, resolveVersion, type LightingVersion, type MovingEffect, type Select } from "@liveline/shared";
import type { RefObject } from "react";
import { useConfirm } from "../playback/useConfirm";
import { formatDateTime } from "../shared/format";
import { averageBpm, hasEffects } from "./editing";
import { EffectControls } from "./EffectControls";
import { fadedFixtures, fadeTiming } from "./fixtures";
import { useEngine } from "../playback/engine";
import { Anchor } from "@mantine/core";
import { Link } from "react-router";
import { livePath } from "../routes";
import { useSongLiveId } from "../shared/songLive";
import { lighting, liveHoldsLighting, useLighting } from "./engine";
import { download } from "../editor/ExportPanel";
import type { Project } from "../shared/api";
import { movingLedSheet } from "./moving";
import { LightingPreview } from "./LightingPreview";
import { MovingControls } from "./MovingControls";
import { GROUP_SIZE, RIG } from "./rig";
import { VersionSelect } from "../video/VersionSelect";
import type { SongVideos } from "../video/useSongVideos";
import { GRIDS, type Grid, type LightingDraft } from "./useLightingDraft";

// スターLEDで選べる光り方
const STAR_SELECTS: readonly Select[] = ["all", "random"];

const describe = (v: LightingVersion) => `${v.name}（${formatDateTime(v.createdAt)}）`;

export function LightingEditor({
  draft,
  project,
  audioRef,
  videos,
}: {
  draft: LightingDraft;
  project: Project;
  audioRef: RefObject<HTMLAudioElement | null>;
  videos: SongVideos;
}) {
  const liveId = useSongLiveId();
  const { data } = draft;
  const { status } = useLighting();
  const { session, settings } = useEngine();
  const noFixtures = Object.values(settings.fixtures).every((f) => f.address === null);
  const { confirm, element } = useConfirm();
  const selectedBlock = draft.selectedBlock;

  const loadVersion = () =>
    data && hasEffects(data)
      ? confirm("作業中の内容は、このバージョンの内容に置き換わります。残したいときは、先にバージョンとして登録してください。開きますか？", () =>
          draft.loadVersion(draft.selectedVersion),
        )
      : draft.loadVersion(draft.selectedVersion);

  const bpm = data ? averageBpm(data.beats) : null;
  const { motion, item } = videos;
  const exportSheet = () => {
    if (!data || !motion || !project.audio) return;
    const sheet = movingLedSheet(data, {
      fps: motion.fps,
      frameCount: Math.ceil((motion.durationMs / 1000) * motion.fps),
      offsetSec: (item?.motionOffsetMs ?? 0) / 1000,
      songDurationSec: project.audio.durationMs / 1000,
    });
    download(`${project.name}-moving-led.json`, JSON.stringify(sheet));
  };
  const productionLighting = videos.item ? resolveVersion(draft.versions, "lighting", videos.item.lightingVersionId) : undefined;

  return (
    <Group align="flex-start" wrap="nowrap" gap="xl">
      {element}
      <Stack gap="md" w={320} style={{ flexShrink: 0 }}>
      <Group>
        <Badge color={status === "open" ? "green" : "gray"} variant="light">
          {status === "open" ? "実機に接続中" : "実機に接続していません"}
        </Badge>
        <Button
          size="xs"
          variant="light"
          color={status === "open" ? "gray" : undefined}
          loading={status === "opening"}
          onClick={() => (status === "open" ? lighting.close() : lighting.open())}
        >
          {status === "open" ? "切断" : "接続"}
        </Button>
      </Group>
      {data && <LightingPreview tracks={draft.tracks!} audioRef={audioRef} fixtures={settings.fixtures} lightingEnabled={settings.lightingEnabled} />}
      {noFixtures && (
        <Text size="xs" c="yellow">
          器具が設定されていません。
          <Anchor component={Link} to={livePath(liveId, "lighting")} size="xs">
            ライブの照明設定
          </Anchor>
          で、器具の開始アドレスを入れてください。
        </Text>
      )}
      {liveHoldsLighting(session.status) && (
        <Text size="xs" c="yellow">
          ライブの再生中・一時停止中は、照明はライブの再生位置の演出を出すので、ここでの確認は器具に出ません。ライブを停止すると出ます。
        </Text>
      )}
      {data && data.audioSha256 !== draft.audioSha256 && (
        <Text size="xs" c="yellow">
          このバージョンの拍は、いまの音源とは別の音源で検出したものです。拍がずれているときは、「拍を検出」でやり直してください。
        </Text>
      )}
      </Stack>

      <Stack gap="md" style={{ flex: 1, minWidth: 0 }}>
      {data && (
        <Stack gap="xs">
          <Group gap={6}>
            <Text size="xs" w={70}>
              クオンタイズ
            </Text>
            <SegmentedControl size="xs" value={draft.grid} data={GRIDS.map((value) => ({ value, label: value }))} onChange={(grid) => draft.setGrid(grid as Grid)} />
            <Text size="xs" c="dimmed">
              小節に対する、ブロックを置く・動かす・伸ばす細かさ
            </Text>
          </Group>
          {selectedBlock ? (
            <>
              <Title order={5}>
                ブロック（{RIG[selectedBlock.group].label}、{selectedBlock.from / CELLS_PER_BEAT + 1} 拍目から {(selectedBlock.to - selectedBlock.from + 1) / CELLS_PER_BEAT} 拍）
              </Title>
              <EffectControls
                effect={selectedBlock.effect as MovingEffect}
                onChange={draft.editBlock}
                onChangeEnd={draft.endEdit}
                speed={{ unit: "回/小節", min: 0.25, max: 16, step: 0.25 }}
                timing={{
                  unitMs: bpm ? (data.beatsPerBar * 60000) / bpm : null,
                  ...(selectedBlock.group === "parLight" ? fadeTiming(fadedFixtures(settings)) : { fadeMs: 0, fixtures: GROUP_SIZE[selectedBlock.group] }),
                }}
                selects={selectedBlock.group === "starLed" ? STAR_SELECTS : undefined}
                singleColor={selectedBlock.group === "starLed"}
                extraPulse={selectedBlock.group === "parLight"}
              />
              {selectedBlock.group === "movingLed" && (
                <MovingControls effect={selectedBlock.effect as MovingEffect} onChange={draft.editBlock} onChangeEnd={draft.endEdit} />
              )}
              <Group>
                <Button size="xs" color="red" variant="light" onClick={draft.deleteSelected}>
                  削除
                </Button>
              </Group>
            </>
          ) : (
            <Text size="sm" c="dimmed">
              ブロックをダブルクリックで配置してください。
            </Text>
          )}
        </Stack>
      )}

      <Stack gap="xs">
        <Title order={5}>全体</Title>
        <Stack gap={4}>
          <Text size="xs" fw={500}>
            本番で使うバージョン
          </Text>
          {videos.item ? (
            <VersionSelect
              disabled={session.status === "playing"}
              versions={draft.versions}
              selected={videos.item.lightingVersionId}
              onSelect={(id) => videos.update({ lightingVersionId: id })}
              describe={describe}
              unselectedLabel="未選択（消灯）"
            />
          ) : (
            <Text size="xs" c="dimmed">
              この曲はセットリストにありません。ライブのセットリストに追加すると、本番で使うバージョンを選べます。
            </Text>
          )}
          {productionLighting && productionLighting.audioSha256 !== draft.audioSha256 && (
            <Text size="xs" c="yellow">
              拍を検出した音源と、いまの音源が違います
            </Text>
          )}
        </Stack>
        <Group align="flex-end">
          {draft.versions.length > 0 && (
            <>
              <NativeSelect
                size="xs"
                w={300}
                value={draft.selectedVersion}
                data={[{ value: "", label: "保存したバージョンを開く" }, ...[...draft.versions].reverse().map((v) => ({ value: v.id, label: describe(v) }))]}
                onChange={(e) => draft.setSelectedVersion(e.currentTarget.value)}
              />
              <Button size="xs" variant="default" disabled={!draft.selectedVersion} onClick={loadVersion}>
                開く
              </Button>
            </>
          )}
        </Group>
        {data && (
          <Group gap="xs">
            <Button size="xs" variant="default" disabled={!motion || !project.audio} onClick={exportSheet}>
              ムービングLEDを Blender 用に書き出す
            </Button>
            {!motion && (
              <Text size="xs" c="dimmed">
                モデルビデオのバージョンを選ぶと書き出せます（fps・尺・開始オフセットを合わせるため）。
              </Text>
            )}
          </Group>
        )}
        {!data ? (
          <Text size="sm" c="dimmed">
            先に、一般タブで拍を検出してください。拍が並んだら、上のタイムラインの照明の行にブロックを置いて、演出を作ります。
          </Text>
        ) : (
          <>
            <Group gap="xs" align="center">
              <Button size="xs" color="gray" variant={draft.barMode ? "filled" : "light"} onClick={() => draft.setBarMode(!draft.barMode)}>
                小節の頭を指定
              </Button>
              <Text size="xs" c="dimmed">
                黄色の線は小節の頭です。このボタンを押してから行をクリックすると、その拍が 1 小節目の 1 拍目になります（Esc でやめます）。
              </Text>
            </Group>
            <Group align="flex-end">
              <TextInput size="xs" w={220} label="バージョンの名前" value={draft.name} onChange={(e) => draft.setName(e.currentTarget.value)} />
              <Button size="xs" onClick={draft.register}>
                バージョンとして登録
              </Button>
              <Text size="xs" c="dimmed">
                拍・BPM・演出は、編集のたびに自動で保存します。ライブで選べるのは、登録したバージョンです。
              </Text>
            </Group>
          </>
        )}
      </Stack>
      </Stack>
    </Group>
  );
}
