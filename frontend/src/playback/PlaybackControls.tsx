import { Alert, Badge, Button, Group, Slider, Stack, Text, Title } from "@mantine/core";
import { useEffect, useState } from "react";
import { formatTime } from "../shared/format";
import { engine, useEngine } from "./engine";
import { usePlaybackActions } from "./usePlaybackActions";

const STATUS_LABELS = {
  standby: ["待機", "gray"],
  playing: ["再生中", "green"],
  paused: ["一時停止", "yellow"],
  ended: ["終了", "blue"],
  fatal: ["エラーで停止", "red"],
} as const;

// 再生位置の表示を更新する。再生中は基準時計から決まる位置が刻々と進む
export function usePosition(): number {
  const [pos, setPos] = useState(() => engine.position());
  useEffect(() => {
    const timer = setInterval(() => setPos(engine.position()), 100);
    return () => clearInterval(timer);
  }, []);
  return pos;
}

// 再生の状態と、一時停止・停止・シークなどの操作
export function PlaybackControls() {
  const { live, plan, session, preflight, checking } = useEngine();
  const pos = usePosition();
  const { status, current, confirm, guard, element } = usePlaybackActions(pos);
  const [drag, setDrag] = useState<number | null>(null);

  if (!live) return null;

  const [statusLabel, statusColor] = STATUS_LABELS[status];

  return (
    <Stack gap="md">
      {element}
      <Group>
        <Title order={5}>{live.name}</Title>
        <Badge color={statusColor}>{statusLabel}</Badge>
        {current && (
          <Text size="sm">
            {plan.songs.indexOf(current) + 1}. {current.name}
          </Text>
        )}
        <Text size="sm" c="dimmed">
          ライブ全体 {formatTime(Math.min(pos, plan.totalSec) * 1000)} / {formatTime(plan.totalSec * 1000)}
        </Text>
      </Group>

      {status === "fatal" && (
        <Alert color="red" title="再生を止めました">
          {session.fatalReason}。原因を解消したら、確認して「再開」を押してください（自動では再開しません）。
        </Alert>
      )}

      <Group>
        {status === "playing" ? (
          <Button size="xs" onClick={() => confirm("再生を一時停止します。", () => engine.pause())}>
            一時停止
          </Button>
        ) : (
          <Button size="xs" disabled={status !== "paused" && status !== "fatal"} onClick={() => engine.resume()}>
            再開
          </Button>
        )}
        <Button size="xs" variant="default" disabled={status === "standby"} onClick={() => guard("再生を停止して、待機に戻ります。", () => engine.stop())}>
          停止
        </Button>
        {current && (status === "playing" || status === "paused") && (
          <Slider
            w={420}
            min={current.startSec}
            max={current.startSec + current.durationSec}
            step={0.1}
            label={(v) => formatTime((v - current.startSec) * 1000)}
            value={drag ?? Math.min(pos, current.startSec + current.durationSec)}
            onChange={setDrag}
            onChangeEnd={(v) => {
              setDrag(null);
              guard(`「${current.name}」の ${formatTime((v - current.startSec) * 1000)} へ移動します。`, () => void engine.seek(v));
            }}
          />
        )}
      </Group>

      <Stack gap="xs">
        <Group>
          <Button size="xs" variant="light" loading={checking} onClick={() => engine.checkAll()}>
            事前チェック
          </Button>
          <Text size="xs" c="dimmed">
            全曲の音源と、選んだ映像・照明が読み込めるかを確かめます。映像を選んでいない曲は NO VIDEO で再生します。再生の開始前にも自動で行い、不足があれば開始を止めます。
          </Text>
        </Group>
        {preflight &&
          (preflight.problems.length === 0 ? (
            <Alert color="green">音源と、選んだ素材はすべて読み込めます。</Alert>
          ) : (
            <Alert color="red" title="素材に問題があります">
              {preflight.problems.map((p) => (
                <Text key={`${p.itemId}-${p.asset}`} size="sm">
                  {p.songName} の{p.asset}: {p.reason}
                </Text>
              ))}
            </Alert>
          ))}
      </Stack>
    </Stack>
  );
}
