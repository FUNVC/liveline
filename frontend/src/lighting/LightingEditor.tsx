// 照明タブ。拍の検出、なぞる演出の選択、バージョンの保存を扱う。なぞる操作そのものは、タイムラインの照明の行で行う

import { Badge, Button, Group, NativeSelect, Stack, Text, TextInput, Title } from "@mantine/core";
import { resolveVersion, type Effect, type LightingVersion } from "@liveline/shared";
import type { RefObject } from "react";
import { useConfirm } from "../playback/useConfirm";
import { formatDateTime } from "../shared/format";
import { averageBpm } from "./editing";
import { EffectControls } from "./EffectControls";
import { fadeTiming } from "./fixtures";
import { useEngine } from "../playback/engine";
import { Anchor } from "@mantine/core";
import { Link } from "react-router";
import { livePath } from "../routes";
import { useSongLiveId } from "../shared/songLive";
import { lighting, liveHoldsLighting, useLighting } from "./engine";
import { OutputMonitor } from "./OutputMonitor";
import { LightEmulator } from "./LightEmulator";
import { VersionSelect } from "../video/VersionSelect";
import type { SongVideos } from "../video/useSongVideos";
import type { LightingDraft } from "./useLightingDraft";

const describe = (v: LightingVersion) => `${v.name}（${formatDateTime(v.createdAt)}）`;

export function LightingEditor({ draft, audioRef, videos }: { draft: LightingDraft; audioRef: RefObject<HTMLAudioElement | null>; videos: SongVideos }) {
  const liveId = useSongLiveId();
  const { data, tool, setTool } = draft;
  const { status } = useLighting();
  const { session, settings } = useEngine();
  const noFixtures = Object.values(settings.fixtures).every((f) => f.address === null);
  const { confirm, element } = useConfirm();
  const { mode } = tool;
  // ブロックを選んでいるときは、その動作を見せて変える。選んでいないときは、新しく塗る動作
  const selectedBlock = draft.selectedBlock;
  const brush = selectedBlock?.effect ?? tool.brush;
  const change = (patch: Partial<Effect>) => {
    if (selectedBlock) draft.editBlock(patch);
    else setTool({ mode: "paint", brush: { ...brush, ...patch } });
  };

  const loadVersion = () =>
    data?.steps.some(Boolean)
      ? confirm("作業中の内容は、このバージョンの内容に置き換わります。残したいときは、先にバージョンとして登録してください。開きますか？", () =>
          draft.loadVersion(draft.selectedVersion),
        )
      : draft.loadVersion(draft.selectedVersion);

  const bpm = data ? averageBpm(data.beats) : null;
  const productionLighting = videos.item ? resolveVersion(draft.versions, "lighting", videos.item.lightingVersionId) : undefined;

  return (
    <Stack gap="md">
      {element}
      <Group>
        <Badge color={status === "open" ? "green" : "gray"} variant="light">
          {status === "open" ? "照明を出力中" : "照明の出力は閉じています"}
        </Badge>
        {status !== "open" && (
          <Button size="xs" variant="light" loading={status === "opening"} onClick={() => lighting.open()}>
            照明の出力を開く
          </Button>
        )}
      </Group>
      <OutputMonitor />
      {noFixtures && (
        <Text size="xs" c="yellow">
          器具が設定されていません。
          <Anchor component={Link} to={livePath(liveId, "lighting")} size="xs">
            ライブの照明プロファイル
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
      {data && <LightEmulator track={draft.track!} audioRef={audioRef} />}

      {data && (
        <Stack gap="xs">
          <Title order={5}>ブロック</Title>
          <EffectControls
            effect={brush}
            active={Boolean(selectedBlock) || mode === "paint"}
            onChange={change}
            onChangeEnd={draft.endEdit}
            speed={{ unit: "回/小節", min: 0.25, max: 16, step: 0.25 }}
            timing={{ unitMs: bpm ? (data.beatsPerBar * 60000) / bpm : null, ...fadeTiming(settings.fixtures) }}
            leading={
              <Button size="xs" color="gray" variant={mode === "erase" ? "filled" : "light"} onClick={() => setTool({ ...tool, mode: "erase" })}>
                削除
              </Button>
            }
          />
          {selectedBlock && (
            <Group gap="xs">
              <Text size="xs" c="yellow">
                選んでいるブロック（{selectedBlock.from + 1}〜{selectedBlock.to + 1} 拍目）の動作を変えています
              </Text>
              <Button size="compact-xs" variant="default" onClick={() => draft.select(null)}>
                選択を解除
              </Button>
            </Group>
          )}
          <Text size="xs" c="dimmed">
            演出を選んで、上のタイムラインの「照明」の行の何もない所をなぞると、なぞった拍にその演出が入ります（ブロックの上は塗り重ねられません）。
            ブロックをクリックすると、つながった範囲ごと選んで、動作を変えられます。掴んで動かすこともできます。同じ動作が続く範囲が 1 つのブロックで、演出はブロックの最初の拍から始まります。
            「サビ前フラッシュ」は 1 小節の長さで置くと、頭で 1 回だけ光って小節の終わりに向けて暗くなります（長く置くと小節ごとにくり返します）。
          </Text>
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
        {!data ? (
          <Text size="sm" c="dimmed">
            先に、一般タブで拍を検出してください。拍が並んだら、演出を選んで、上のタイムラインの「照明」の行をなぞります。
          </Text>
        ) : (
          <>
            <Group gap="xs" align="center">
              <Button size="xs" color="gray" variant={mode === "bar" ? "filled" : "light"} onClick={() => setTool({ ...tool, mode: "bar" })}>
                小節の頭を指定
              </Button>
              <Text size="xs" c="dimmed">
                黄色の線は小節の頭です。このボタンのあとに行をクリックすると、その拍が 1 小節目の 1 拍目になります。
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
  );
}
