import { Badge, Button, Group, Text, Tooltip } from "@mantine/core";
import { formatTime } from "../shared/format";
import { engine, useEngine } from "./engine";
import { usePlaybackActions, usePosition } from "./usePlaybackActions";

const STATUS_LABELS = {
  standby: ["待機", "gray"],
  playing: ["再生中", "green"],
  paused: ["一時停止", "yellow"],
  ended: ["終了", "blue"],
  fatal: ["エラーで停止", "red"],
} as const;

// タイムラインの操作行に並べる、再生の状態と一時停止・再開・停止、事前チェック
export function LiveTransport() {
  const { plan, checking } = useEngine();
  const pos = usePosition();
  const { status, current, guard, element } = usePlaybackActions(pos);
  const [statusLabel, statusColor] = STATUS_LABELS[status];

  return (
    <Group gap="sm">
      {element}
      <Badge color={statusColor}>{statusLabel}</Badge>
      {status === "playing" ? (
        <Button size="xs" onClick={() => guard("再生を一時停止します。", () => engine.pause())}>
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
      {current && (
        <Text size="sm">
          {plan.songs.indexOf(current) + 1}. {current.name}
        </Text>
      )}
      <Text ff="monospace" size="lg">
        {formatTime(Math.min(pos, plan.totalSec) * 1000)} / {formatTime(plan.totalSec * 1000)}
      </Text>
      <Tooltip multiline w={320} label="全曲の音源と、選んだ映像・照明が読み込めるかを確かめます。映像を選んでいない曲は NO VIDEO で再生します。再生の開始前にも自動で行い、問題があれば開始を止めます。">
        <Button size="xs" variant="light" loading={checking} onClick={() => engine.checkAll()}>
          事前チェック
        </Button>
      </Tooltip>
    </Group>
  );
}
