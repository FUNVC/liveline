import { Button, Switch, Group, Kbd, SegmentedControl, Slider, Text } from "@mantine/core";
import { IconChevronLeft, IconChevronRight, IconPlayerPause, IconPlayerPlay, IconVolume } from "@tabler/icons-react";
import { useEffect, useRef, useState, type RefObject } from "react";
import { formatTime } from "../shared/format";
import { RATE_KEYS, RATES, SEEKS } from "../timing/shortcuts";

// 割り当てのあるボタンには、キーを Kbd で添える。割り当ては shortcuts.ts で決める
const Key = ({ children }: { children: string }) => <Kbd size="xs">{children}</Kbd>;

// 再生・一時停止、現在時刻、前後への移動、速度、Undo / Redo。常に画面上部に出す
export function TransportBar({
  audioRef,
  durationMs,
  rate,
  onRate,
  onSeek,
  returnOnPause,
  onReturnOnPause,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}: {
  audioRef: RefObject<HTMLAudioElement | null>;
  durationMs: number;
  rate: number;
  onRate: (rate: number) => void;
  onSeek: (sec: number) => void;
  returnOnPause: boolean;
  onReturnOnPause: (value: boolean) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
}) {
  const timeRef = useRef<HTMLSpanElement>(null);
  const [playing, setPlaying] = useState(false);
  const [volume, setVolume] = useState(100);

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume / 100;
  }, [audioRef, volume]);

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
      <Button size="sm" rightSection={<Key>Space</Key>} onClick={toggle}>
        {playing ? <IconPlayerPause size={16} /> : <IconPlayerPlay size={16} />}
      </Button>
      <Text ff="monospace" size="lg">
        <span ref={timeRef}>0:00.00</span> / {formatTime(durationMs)}
      </Text>
      <Group gap={4}>
        {SEEKS.map(({ key, sec }) => (
          <Button key={key} size="compact-sm" variant="default" rightSection={<Key>{key.toUpperCase()}</Key>} onClick={() => onSeek(sec)}>
            {sec < 0 ? <IconChevronLeft size={14} /> : null}{Math.abs(sec)} 秒{sec > 0 ? <IconChevronRight size={14} /> : null}
          </Button>
        ))}
      </Group>
      <Switch size="xs" label="一時停止で再生開始位置に戻る" checked={returnOnPause} onChange={(e) => onReturnOnPause(e.currentTarget.checked)} />
      <SegmentedControl
        size="xs"
        data={RATES.map((r, i) => ({
          value: String(r),
          label: (
            <Group gap={6} wrap="nowrap" justify="center">
              {r}x <Key>{RATE_KEYS[i]}</Key>
            </Group>
          ),
        }))}
        value={String(rate)}
        onChange={(v) => onRate(Number(v))}
      />
      <Group gap={6} wrap="nowrap">
        <IconVolume size={16} />
        <Slider w={110} size="sm" min={0} max={100} value={volume} onChange={setVolume} label={(v) => `${v}%`} aria-label="音量" />
      </Group>
      <Group gap={4} ml="auto">
        <Button size="compact-sm" variant="light" leftSection="↶" rightSection={<Key>⌘Z</Key>} disabled={!canUndo} onClick={onUndo}>
          元に戻す
        </Button>
        <Button size="compact-sm" variant="light" leftSection="↷" rightSection={<Key>⇧⌘Z</Key>} disabled={!canRedo} onClick={onRedo}>
          やり直す
        </Button>
      </Group>
    </Group>
  );
}
