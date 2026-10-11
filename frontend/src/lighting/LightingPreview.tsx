// 照明タブの左側に出す、ライトのプレビュー。編集中の演出を、音源の再生位置で計算した色・向きを出す。
// LEDパーライトは DMX と同じ並び（アドレスを設定した器具の中の順番と台数）で数える。器具ごとのフェードと遅延は入れない。
// 照明の出力を開いているときは、実際に器具へ送っている色も別に出す。
// 毎フレーム描き直すので、React の再描画を通さずに直接スタイル・canvas を書き換える

import { Group, Stack, Text } from "@mantine/core";
import type { FixtureId, FixtureSettings, OutputSettings, Rgb } from "@liveline/shared";
import { Fragment, useRef, type RefObject } from "react";
import { useAnimationFrame } from "../shared/useAnimationFrame";
import { beamDirection, type MovingState } from "./moving";
import { useLighting } from "./engine";
import { OutputMonitor } from "./OutputMonitor";
import { LYRIC_BAND, RIG, type LyricScreen } from "./rig";
import { stageAt } from "./stage";
import type { PlayClock } from "../video/useSyncedVideo";
import { paintSwatch, rgbCss, scaleRgb, Swatch } from "./Swatch";
import type { Tracks } from "./track";

const MOVING_SIZE = 36;
// 台の位置（上端の中央）から光を伸ばす長さ
const BEAM_PX = 28;

function drawMoving(canvas: HTMLCanvasElement, { pan, tilt, color, intensity }: MovingState) {
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, MOVING_SIZE, MOVING_SIZE);
  ctx.fillStyle = "#555";
  ctx.fillRect(MOVING_SIZE / 2 - 4, 0, 8, 4);
  if (intensity === 0) return;
  // 正面から見た図（x を横、z を縦）
  const [x, , z] = beamDirection(pan, tilt);
  ctx.strokeStyle = rgbCss(scaleRgb(color, intensity));
  ctx.lineWidth = 4;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(MOVING_SIZE / 2, 4);
  ctx.lineTo(MOVING_SIZE / 2 + x * BEAM_PX, 4 - z * BEAM_PX);
  ctx.stroke();
}

const SCREEN_LABELS: Record<LyricScreen, string> = { lyricA: "左", lyricB: "右" };
const SCREENS: LyricScreen[] = ["lyricA", "lyricB"];
const isTopRow = (y: number) => y < LYRIC_BAND.y;

export function LightingPreview({
  tracks,
  audioRef,
  fixtures,
  lightingEnabled,
}: {
  tracks: Tracks;
  audioRef: RefObject<PlayClock | null>;
  fixtures: Record<FixtureId, FixtureSettings>;
  lightingEnabled: OutputSettings["lightingEnabled"];
}) {
  const movingRefs = useRef<(HTMLCanvasElement | null)[]>([]);
  const parRefs = useRef<(HTMLDivElement | null)[]>([]);
  const panelRefs = useRef<(HTMLDivElement | null)[]>([]);
  const starRef = useRef<HTMLDivElement>(null);
  // 実機の色は、接続しているときだけ出す
  const { status } = useLighting();

  useAnimationFrame(() => {
    const stage = stageAt(tracks, audioRef.current?.currentTime ?? 0, fixtures, lightingEnabled);
    stage.movingLed.forEach((state, i) => {
      const canvas = movingRefs.current[i];
      if (canvas) drawMoving(canvas, state);
    });
    for (const [refs, colors] of [[parRefs, stage.parLight], [panelRefs, stage.panelFx]] as const) {
      colors.forEach((rgb, i) => {
        const el = refs.current[i];
        if (el) paintSwatch(el, rgb);
      });
    }
    // 星は 1 つずつ見せると多すぎるので、いちばん明るいものを代表にする
    const brightest = stage.starLed.reduce<Rgb>((a, b) => (b[0] + b[1] + b[2] > a[0] + a[1] + a[2] ? b : a), [0, 0, 0]);
    if (starRef.current) paintSwatch(starRef.current, brightest);
  });

  const panelSwatches = (screen: LyricScreen, top: boolean) => (
    <Group gap={6} wrap="nowrap" justify="center">
      {RIG.panelFx.fixtures.map((f, i) =>
        f.screen === screen && isTopRow(f.y) === top ? (
          <Swatch
            key={i}
            ref={(el) => {
              panelRefs.current[i] = el;
            }}
          />
        ) : null,
      )}
    </Group>
  );

  return (
    <Stack gap="sm">
      <Group gap="md" align="flex-start" wrap="nowrap">
        <Stack gap={2}>
          <Text size="xs" c="dimmed">
            {RIG.movingLed.label}
          </Text>
          <Group gap={6} wrap="nowrap">
            {RIG.movingLed.fixtures.map((f, i) => (
              <canvas
                key={f.id}
                ref={(el) => {
                  movingRefs.current[i] = el;
                }}
                title={f.id}
                width={MOVING_SIZE}
                height={MOVING_SIZE}
                style={{ background: "black", borderRadius: 3 }}
              />
            ))}
          </Group>
        </Stack>
        <Stack gap={2}>
          <Text size="xs" c="dimmed">
            {RIG.starLed.label}
          </Text>
          <Swatch ref={starRef} style={{ width: MOVING_SIZE, height: MOVING_SIZE }} />
        </Stack>
      </Group>
      {status === "open" && <OutputMonitor />}
      <Group gap={6} wrap="nowrap">
        <Text size="xs" c="dimmed">
          {RIG.parLight.label}
        </Text>
        {Array.from({ length: RIG.parLight.count }, (_, i) => (
          <Swatch
            key={i}
            ref={(el) => {
              parRefs.current[i] = el;
            }}
          />
        ))}
      </Group>
      <Stack gap={2}>
        <Text size="xs" c="dimmed">
          {RIG.panelFx.label}
        </Text>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4, width: 280 }}>
          {[true, false].map((top) => (
            <Fragment key={String(top)}>
              {SCREENS.map((screen) => (
                <Fragment key={screen}>{panelSwatches(screen, top)}</Fragment>
              ))}
              {top &&
                SCREENS.map((screen) => (
                  <Text key={screen} size="xs" c="dimmed" ta="center">
                    {SCREEN_LABELS[screen]}
                  </Text>
                ))}
            </Fragment>
          ))}
        </div>
      </Stack>
    </Stack>
  );
}
