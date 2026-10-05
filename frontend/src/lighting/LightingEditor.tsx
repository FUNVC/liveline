// 照明タブ。拍の検出、なぞる演出の選択、バージョンの保存を扱う。なぞる操作そのものは、タイムラインの照明の行で行う

import { Badge, Button, ColorInput, Group, NativeSelect, NumberInput, Slider, Stack, Text, TextInput, Title } from "@mantine/core";
import { EFFECT_NAMES, type Effect, type LightingVersion, type Rgb } from "@textalive/shared";
import type { RefObject } from "react";
import { useConfirm } from "../playback/useConfirm";
import { formatDateTime } from "../shared/format";
import { EFFECT_LABELS } from "./effects";
import { useEngine } from "../playback/engine";
import { Anchor } from "@mantine/core";
import { Link } from "react-router";
import { livePath } from "../routes";
import { useSongLiveId } from "../shared/songLive";
import { lighting, liveHoldsLighting, useLighting } from "./engine";
import { OutputMonitor } from "./OutputMonitor";
import { LightEmulator } from "./LightEmulator";
import type { LightingDraft } from "./useLightingDraft";

const toHex = (rgb: Rgb) => "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;

const describe = (v: LightingVersion) => `${v.name}（${formatDateTime(v.createdAt)}）`;

export function LightingEditor({ draft, audioRef }: { draft: LightingDraft; audioRef: RefObject<HTMLAudioElement | null> }) {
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
    else setTool({ ...tool, brush: { ...brush, ...patch } });
  };

  const detect = () =>
    data?.steps.some(Boolean) ? confirm("拍を検出し直すと、いまの編集内容は消えます。実行しますか？", draft.detect) : draft.detect();

  const loadVersion = () =>
    data?.steps.some(Boolean)
      ? confirm("作業中の内容は、このバージョンの内容に置き換わります。残したいときは、先にバージョンとして登録してください。開きますか？", () =>
          draft.loadVersion(draft.selectedVersion),
        )
      : draft.loadVersion(draft.selectedVersion);

  const bpm = data && data.beats.length > 1 ? (60 * (data.beats.length - 1)) / (data.beats[data.beats.length - 1] - data.beats[0]) : null;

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
          <Group gap="xs" align="flex-end">
            <Button size="xs" color="gray" variant={mode === "erase" ? "filled" : "light"} onClick={() => setTool({ ...tool, mode: "erase" })}>
              削除
            </Button>
            {EFFECT_NAMES.map((name) => (
              <Button
                key={name}
                size="xs"
                variant={(selectedBlock || mode === "paint") && brush.name === name ? "filled" : "light"}
                onClick={() => {
                  if (selectedBlock) {
                    draft.editBlock({ name });
                    draft.endEdit();
                  } else setTool({ mode: "paint", brush: { ...brush, name } });
                }}
              >
                {EFFECT_LABELS[name]}
              </Button>
            ))}
          </Group>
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
          <Group gap="lg" align="flex-end">
            <Stack gap={2} w={220}>
              <Text size="xs">速さ（回/小節）: {brush.speed}</Text>
              <Slider min={0.25} max={16} step={0.25} value={brush.speed} onChange={(speed) => change({ speed })} onChangeEnd={draft.endEdit} />
            </Stack>
            <Stack gap={2} w={220}>
              <Text size="xs">明るさ: {brush.brightness}</Text>
              <Slider min={0} max={1} step={0.01} value={brush.brightness} onChange={(brightness) => change({ brightness })} onChangeEnd={draft.endEdit} />
            </Stack>
            <ColorInput
              size="xs"
              label="色（レインボーでは使わない）"
              w={200}
              format="hex"
              value={toHex(brush.color)}
              onChange={(hex) => /^#[0-9a-f]{6}$/i.test(hex) && change({ color: fromHex(hex) })}
              onChangeEnd={draft.endEdit}
            />
          </Group>
          <Text size="xs" c="dimmed">
            演出を選んで、上のタイムラインの「照明」の行の何もない所をなぞると、なぞった拍にその演出が入ります（ブロックの上は塗り重ねられません）。
            ブロックをクリックすると、つながった範囲ごと選んで、動作を変えられます。掴んで動かすこともできます。同じ動作が続く範囲が 1 つのブロックで、演出はブロックの最初の拍から始まります。
          </Text>
        </Stack>
      )}

      <Stack gap="xs">
        <Title order={5}>全体</Title>
        <Group align="flex-end">
          <NumberInput
            size="xs"
            w={170}
            label="BPM（分かっていれば）"
            description="空なら、音源からテンポも求めます"
            min={30}
            max={300}
            decimalScale={2}
            value={draft.bpm ?? ""}
            onChange={(v) => draft.setBpm(typeof v === "number" ? v : null)}
          />
          <Button size="xs" variant="light" loading={draft.detecting} onClick={detect}>
            拍を検出
          </Button>
          {bpm && (
            <Text size="xs" c="dimmed">
              {data!.beats.length} 拍、平均 {bpm.toFixed(1)} BPM
            </Text>
          )}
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
            「拍を検出」で、音源から拍を求めます（AI 環境が要ります）。BPM が分かっていれば入れると、そのテンポの等間隔の拍になります。
            拍が並んだら、演出を選んで、上のタイムラインの「照明」の行をなぞります。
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
            <Group gap="xs" align="center">
              <Text size="xs">拍の起点（全体を動かす）</Text>
              {[-10, -1, 1, 10].map((ms) => (
                <Button key={ms} size="compact-xs" variant="default" onClick={() => draft.shift(ms / 1000)}>
                  {ms > 0 ? `+${ms}` : ms} ms
                </Button>
              ))}
              <Button size="compact-xs" variant="light" onClick={draft.alignBarToPlayhead}>
                小節を合わせる
              </Button>
              <Text size="xs" c="dimmed">
                音源を止めた位置が実際の小節の頭のとき、いちばん近い黄色い線をそこに合わせます（拍も一緒に動きます）。取り消しの履歴は消えます。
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
