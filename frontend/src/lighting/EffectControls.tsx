// 演出の選び方（明るさの変わり方・ライトの選ばれ方・向き・色・速さ・明るさ）。曲の照明タブと、ライブの演出テストで共通に使う

import { ColorInput, Group, SegmentedControl, Slider, Stack, Switch, Text } from "@mantine/core";
import { DIRECTIONS, ENVELOPES, PALETTES, SELECTS, type Effect, type Rgb, type Select } from "@liveline/shared";
import { DIRECTION_LABELS, ENVELOPE_DEFS, PALETTE_LABELS, SELECT_DEFS, shortestStep, usesDirection, usesSecondColor } from "./effects";

const toHex = (rgb: Rgb) => "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;

// 切り替わりの間隔がフェードの何倍より短いと、ぼやけると知らせるか。1 倍だと明るさが上がりきらず、2 倍までは切り替わりの大半がフェードになる
const BLUR_RATIO = 2;

export function EffectControls({
  effect,
  disabled,
  onChange,
  onChangeEnd,
  speed,
  timing,
  selects = SELECTS,
  singleColor = false,
  extraPulse = false,
}: {
  effect: Effect;
  disabled?: boolean;
  onChange: (patch: Partial<Effect>) => void;
  // スライダーを離したときと、ボタンで選んだとき。取り消しの区切りにする
  onChangeEnd?: () => void;
  speed: { unit: string; min: number; max: number; step: number };
  // 切り替わりがフェードでぼやけるかを見積もるための値。unitMs は速さの単位（1 小節や 1 秒）の長さ。分からなければ null
  timing: { unitMs: number | null; fadeMs: number; fixtures: number };
  // 選べるライトの選ばれ方。スターLEDのように絞るグループで渡す
  selects?: readonly Select[];
  // 色の付け方を単色に固定するか。固定のときは、色の付け方を選ばせない
  singleColor?: boolean;
  // 追加パルス（ほかで決まった明るさに、別の速さのパルスを掛ける）を選ばせるか。LEDパーライトで渡す
  extraPulse?: boolean;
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
          明るさ
        </Text>
        <SegmentedControl
          size="xs"
          disabled={disabled}
          value={effect.envelope}
          data={ENVELOPES.map((value) => ({ value, label: ENVELOPE_DEFS[value].label }))}
          onChange={(envelope) => pick({ envelope: envelope as Effect["envelope"] })}
        />
      </Group>
      <Group gap={6}>
        <Text size="xs" w={70}>
          選ばれ方
        </Text>
        <SegmentedControl
          size="xs"
          disabled={disabled}
          value={effect.select}
          data={selects.map((value) => ({ value, label: SELECT_DEFS[value].label }))}
          onChange={(select) => pick({ select: select as Effect["select"] })}
        />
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
        {effect.palette !== "rainbow" && (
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
        {usesSecondColor(effect.palette) && (
          <ColorInput
            size="xs"
            w={140}
            format="hex"
            disabled={disabled}
            value={toHex(effect.color2)}
            onChange={(hex) => /^#[0-9a-f]{6}$/i.test(hex) && onChange({ color2: fromHex(hex) })}
            onChangeEnd={onChangeEnd}
          />
        )}
      </Group>
      {usesSecondColor(effect.palette) && (
        <Group gap={6} align="center">
          <Text size="xs" w={70}>
            色の切り替え
          </Text>
          {/* 切りは 0。入れたときは、速さの単位あたり 1 回から始める */}
          <Switch size="xs" disabled={disabled} checked={effect.colorRhythm > 0} onChange={(e) => pick({ colorRhythm: e.currentTarget.checked ? 1 : 0 })} />
          <Stack gap={2} w={220}>
            <Text size="xs">
              速さ（{speed.unit}）: {effect.colorRhythm}
            </Text>
            <Slider
              disabled={disabled || effect.colorRhythm === 0}
              min={speed.min}
              max={speed.max}
              step={speed.step}
              value={effect.colorRhythm}
              onChange={(v) => onChange({ colorRhythm: v })}
              onChangeEnd={onChangeEnd}
            />
          </Stack>
        </Group>
      )}
      {extraPulse && (
        <Group gap={6} align="center">
          <Text size="xs" w={70}>
            追加パルス
          </Text>
          <Switch size="xs" disabled={disabled} checked={effect.pulseOn} onChange={(e) => pick({ pulseOn: e.currentTarget.checked })} />
          <Stack gap={2} w={220}>
            <Text size="xs">
              速さ（{speed.unit}）: {effect.pulseSpeed}
            </Text>
            <Slider
              disabled={disabled || !effect.pulseOn}
              min={speed.min}
              max={speed.max}
              step={speed.step}
              value={effect.pulseSpeed}
              onChange={(v) => onChange({ pulseSpeed: v })}
              onChangeEnd={onChangeEnd}
            />
          </Stack>
        </Group>
      )}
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
          {SELECT_DEFS[effect.select].directional ? "「中央から両側へ」のように動く順番が少ない向きにする" : "ゆっくりした光り方にする"}
          と、はっきりします。
        </Text>
      )}
    </Stack>
  );
}
