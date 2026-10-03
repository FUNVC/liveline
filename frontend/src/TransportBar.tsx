import { ActionIcon, Group, SegmentedControl, Text, Tooltip } from "@mantine/core";
import { useEffect, useRef, useState, type RefObject } from "react";
import { formatTime } from "./format";

export const RATES = [0.5, 0.75, 1];

// 再生・一時停止、現在時刻、速度、Undo / Redo。常に画面上部に出す
export function TransportBar({
  audioRef,
  durationMs,
  rate,
  onRate,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}: {
  audioRef: RefObject<HTMLAudioElement | null>;
  durationMs: number;
  rate: number;
  onRate: (rate: number) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
}) {
  const timeRef = useRef<HTMLSpanElement>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const sync = () => setPlaying(!audio.paused);
    audio.addEventListener("play", sync);
    audio.addEventListener("pause", sync);
    let id = 0;
    const tick = () => {
      if (timeRef.current) timeRef.current.textContent = formatTime(audio.currentTime * 1000);
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(id);
      audio.removeEventListener("play", sync);
      audio.removeEventListener("pause", sync);
    };
  }, [audioRef]);

  const toggle = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) audio.play();
    else audio.pause();
  };

  return (
    <Group gap="md" px="md" py={6}>
      <Tooltip label="再生・一時停止（Space）">
        <ActionIcon variant="filled" size="lg" onClick={toggle}>
          {playing ? "⏸" : "▶"}
        </ActionIcon>
      </Tooltip>
      <Text ff="monospace" size="lg">
        <span ref={timeRef}>0:00.00</span> / {formatTime(durationMs)}
      </Text>
      <SegmentedControl
        size="xs"
        data={RATES.map((r) => ({ value: String(r), label: `${r}x` }))}
        value={String(rate)}
        onChange={(v) => onRate(Number(v))}
      />
      <Group gap={4} ml="auto">
        <Tooltip label="元に戻す（Cmd+Z）">
          <ActionIcon variant="light" disabled={!canUndo} onClick={onUndo}>
            ↶
          </ActionIcon>
        </Tooltip>
        <Tooltip label="やり直す（Shift+Cmd+Z）">
          <ActionIcon variant="light" disabled={!canRedo} onClick={onRedo}>
            ↷
          </ActionIcon>
        </Tooltip>
      </Group>
    </Group>
  );
}
