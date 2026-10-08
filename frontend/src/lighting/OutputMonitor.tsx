// LEDパーライトの、いま器具に送っている色を、器具ごとに並べる。照明が光らないとき、計算の側か、送信・配線の側かを切り分けるために使う

import { Group, Stack, Text, Tooltip } from "@mantine/core";
import type { Rgb } from "@liveline/shared";
import { useEffect, useState } from "react";
import { lighting } from "./engine";
import { FIXTURE_IDS } from "@liveline/shared";
import { Swatch } from "./Swatch";

const REFRESH_MS = 100;

export function OutputMonitor() {
  const [colors, setColors] = useState(() => lighting.currentColors());
  useEffect(() => {
    const timer = setInterval(() => setColors(lighting.currentColors()), REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  const configured = FIXTURE_IDS.filter((id) => colors[id] !== null);
  return (
    <Group gap={6} wrap="nowrap">
      <Text size="xs" c="dimmed">
        LEDパーライト（実機）
      </Text>
      {configured.length === 0 ? (
        <Text size="xs" c="dimmed">
          （出力が閉じているか、器具が設定されていません）
        </Text>
      ) : (
        configured.map((id) => {
          const [r, g, b] = colors[id] as Rgb;
          return (
            <Tooltip key={id} label={`${id}: R ${r} / G ${g} / B ${b}`}>
              <Stack gap={0} align="center">
                <Swatch rgb={[r, g, b]} />
                <Text size="10px" c="dimmed">
                  {id}
                </Text>
              </Stack>
            </Tooltip>
          );
        })
      )}
    </Group>
  );
}
