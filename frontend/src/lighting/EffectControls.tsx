// 演出の選び方（よく使う組み合わせ・光り方・向き・色・速さ・明るさ）。曲の照明タブと、ライブの演出テストで共通に使う

import { Button, ColorInput, Group, SegmentedControl, Slider, Stack, Text } from "@mantine/core";
import { DIRECTIONS, PALETTES, PATTERNS, type Effect, type Pattern, type Rgb } from "@liveline/shared";
import type { ReactNode } from "react";
import { applyPreset, DIRECTION_LABELS, PALETTE_LABELS, PATTERN_DEFS, PRESETS, shortestStep, usesDirection } from "./effects";

const toHex = (rgb: Rgb) => "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;

// 切り替わりの間隔がフェードの何倍より短いと、ぼやけると知らせるか。1 倍だと明るさが上がりきらず、2 倍までは切り替わりの大半がフェードになる
const BLUR_RATIO = 2;

export function EffectControls({
  effect,
  active,
  disabled,
  onChange,
  onChangeEnd,
  speed,
  timing,
  leading,
  patterns = PATTERNS,
  singleColor = false,
}: {
  effect: Effect;
  // 光り方のボタンを選んだ表示にするか
  active: boolean;
  disabled?: boolean;
  onChange: (patch: Partial<Effect>) => void;
  // スライダーを離したときと、ボタンで選んだとき。取り消しの区切りにする
  onChangeEnd?: () => void;
  speed: { unit: string; min: number; max: number; step: number };
  // 切り替わりがフェードでぼやけるかを見積もるための値。unitMs は速さの単位（1 小節や 1 秒）の長さ。分からなければ null
  timing: { unitMs: number | null; fadeMs: number; fixtures: number };
  // 光り方の行の先頭に置くもの（削除ボタンなど）
  leading?: ReactNode;
  // 選べる光り方。スターLEDのように絞るグループで渡す
  patterns?: readonly Pattern[];
  // 色の付け方を単色に固定するか。固定のときは、色の付け方を選ばせない
  singleColor?: boolean;
}) {
  const pick = (patch: Partial<Effect>) => {
    onChange(patch);
    onChangeEnd?.();
  };
  const step = shortestStep(effect, timing.fixtures);
  const stepMs = step !== null && timing.unitMs !== null ? step * timing.unitMs : null;
  const blurred = stepMs !== null && timing.fadeMs > 0 && stepMs < timing.fadeMs * BLUR_RATIO;

  return (
    <Stack gap="xs">
      <Group gap={6}>
        <Text size="xs" w={70}>
          よく使う
        </Text>
        {PRESETS.filter((p) => patterns.includes(p.effect.pattern) && (!singleColor || p.effect.palette === "single")).map((preset) => (
          <Button key={preset.label} size="compact-xs" variant="default" disabled={disabled} onClick={() => pick(applyPreset(effect, preset))}>
            {preset.label}
          </Button>
        ))}
      </Group>
      <Group gap={6}>
        <Text size="xs" w={70}>
          光り方
        </Text>
        {leading}
        {patterns.map((pattern) => (
          <Button
            key={pattern}
            size="xs"
            disabled={disabled}
            variant={active && effect.pattern === pattern ? "filled" : "light"}
            onClick={() => pick({ pattern })}
          >
            {PATTERN_DEFS[pattern].label}
          </Button>
        ))}
      </Group>
      <Group gap={6}>
        <Text size="xs" w={70}>
          向き
        </Text>
        <SegmentedControl
          size="xs"
          disabled={disabled || !usesDirection(effect)}
          value={effect.direction}
          data={DIRECTIONS.map((value) => ({ value, label: DIRECTION_LABELS[value] }))}
          onChange={(direction) => pick({ direction: direction as Effect["direction"] })}
        />
      </Group>
      <Group gap={6} align="center">
        <Text size="xs" w={70}>
          色
        </Text>
        {!singleColor && (
        <SegmentedControl
          size="xs"
          disabled={disabled}
          value={effect.palette}
          data={PALETTES.map((value) => ({ value, label: PALETTE_LABELS[value] }))}
          onChange={(palette) => pick({ palette: palette as Effect["palette"] })}
        />
        )}
        {effect.palette === "single" && (
          <ColorInput
            size="xs"
            w={140}
            format="hex"
            disabled={disabled}
            value={toHex(effect.color)}
            onChange={(hex) => /^#[0-9a-f]{6}$/i.test(hex) && onChange({ color: fromHex(hex) })}
            onChangeEnd={onChangeEnd}
          />
        )}
      </Group>
      <Group gap="lg" align="flex-end">
        <Stack gap={2} w={220}>
          <Text size="xs">
            速さ（{speed.unit}）: {effect.speed}
          </Text>
          <Slider
            disabled={disabled}
            min={speed.min}
            max={speed.max}
            step={speed.step}
            value={effect.speed}
            onChange={(v) => onChange({ speed: v })}
            onChangeEnd={onChangeEnd}
          />
        </Stack>
        <Stack gap={2} w={220}>
          <Text size="xs">明るさ: {effect.brightness}</Text>
          <Slider
            disabled={disabled}
            min={0}
            max={1}
            step={0.01}
            value={effect.brightness}
            onChange={(brightness) => onChange({ brightness })}
            onChangeEnd={onChangeEnd}
          />
        </Stack>
      </Group>
      {blurred && (
        <Text size="xs" c="yellow">
          切り替わりの間隔（約 {Math.round(stepMs)} ms）が器具のフェード（{timing.fadeMs} ms）に近く、光り方がぼやけます。速さを下げるか、
          {PATTERN_DEFS[effect.pattern].directional ? "「中央から両側へ」のように動く順番が少ない向きにする" : "ゆっくりした光り方にする"}
          と、はっきりします。
        </Text>
      )}
    </Stack>
  );
}
