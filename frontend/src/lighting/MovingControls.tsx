// ムービングLEDの向きの動かし方の選び方。光り方・色・速さ・明るさは EffectControls で選ぶ

import { Button, Group, Slider, Stack, Text } from "@mantine/core";
import { MOVING_MOTIONS, type MovingEffect, type MovingMotion } from "@liveline/shared";

const MOTION_LABELS: Record<MovingMotion, string> = { fixed: "止める", sweep: "左右に振る", circle: "円を描く" };

type Field = { key: "pan" | "tilt" | "range"; label: string; min: number; max: number };

const FIELDS: Field[] = [
  { key: "pan", label: "pan（度）", min: -90, max: 90 },
  { key: "tilt", label: "tilt（度）", min: 0, max: 90 },
  { key: "range", label: "振れ幅（度）", min: 0, max: 90 },
];

export function MovingControls({
  effect,
  onChange,
  onChangeEnd,
}: {
  effect: MovingEffect;
  onChange: (patch: Partial<MovingEffect>) => void;
  onChangeEnd: () => void;
}) {
  return (
    <Stack gap="xs">
      <Group gap={6}>
        <Text size="xs" w={70}>
          動かし方
        </Text>
        {MOVING_MOTIONS.map((motion) => (
          <Button
            key={motion}
            size="xs"
            variant={effect.motion === motion ? "filled" : "light"}
            onClick={() => {
              onChange({ motion });
              onChangeEnd();
            }}
          >
            {MOTION_LABELS[motion]}
          </Button>
        ))}
      </Group>
      <Group gap="lg" align="flex-end">
        {FIELDS.map(({ key, label, min, max }) => (
          <Stack key={key} gap={2} w={160}>
            <Text size="xs">
              {label}: {effect[key]}
            </Text>
            <Slider
              min={min}
              max={max}
              step={1}
              disabled={key === "range" && effect.motion === "fixed"}
              value={effect[key]}
              onChange={(v) => onChange({ [key]: v })}
              onChangeEnd={onChangeEnd}
            />
          </Stack>
        ))}
      </Group>
    </Stack>
  );
}
