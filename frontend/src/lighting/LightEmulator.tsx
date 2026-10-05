// 8 台の器具（a〜h）の光り方を画面に出す。器具をつながなくても、音源の再生位置にある演出を確かめられる。
// 並びは a→h を左から右とし、器具の設定（使う・使わない、遅延）は反映しない

import { Group, Stack, Text } from "@mantine/core";
import type { Rgb } from "@textalive/shared";
import { useEffect, useRef, type RefObject } from "react";
import { renderEffect } from "./effects";
import { FIXTURE_IDS } from "@textalive/shared";
import type { Track } from "./track";

const SIZE = 40;

const glow = ([r, g, b]: Rgb) => {
  const color = `rgb(${r}, ${g}, ${b})`;
  return { background: color, boxShadow: r + g + b > 0 ? `0 0 ${SIZE / 2}px ${color}` : "none" };
};

export function LightEmulator({ track, audioRef }: { track: Track; audioRef: RefObject<HTMLAudioElement | null> }) {
  const lampRefs = useRef<(HTMLDivElement | null)[]>([]);

  // 毎フレーム描き直すので、React の再描画を通さずに直接スタイルを書き換える
  useEffect(() => {
    let id = 0;
    const tick = () => {
      const hit = track.at(audioRef.current?.currentTime ?? 0);
      lampRefs.current.forEach((lamp, i) => {
        if (!lamp) return;
        const rgb: Rgb = hit ? renderEffect(hit.effect, hit.beats, i, FIXTURE_IDS.length) : [0, 0, 0];
        Object.assign(lamp.style, glow(rgb));
      });
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [track, audioRef]);

  return (
    <Group gap="md">
      {FIXTURE_IDS.map((id, i) => (
        <Stack key={id} gap={4} align="center">
          <div
            ref={(el) => {
              lampRefs.current[i] = el;
            }}
            style={{ width: SIZE, height: SIZE, borderRadius: "50%", border: "1px solid var(--mantine-color-dark-3)", background: "black" }}
          />
          <Text size="xs" c="dimmed">
            {id}
          </Text>
        </Stack>
      ))}
    </Group>
  );
}
