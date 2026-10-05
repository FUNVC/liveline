import { Alert, Badge, Button, Group, Slider, Stack, Switch, Table, Text, Title } from "@mantine/core";
import { useEffect, useState } from "react";
import { formatTime } from "../shared/format";
import { engine, useEngine } from "./engine";
import { OutputsPanel } from "./OutputsPanel";
import { songIndexAt, type Mode } from "./timeline";
import { useConfirm } from "./useConfirm";

const STATUS_LABELS = {
  standby: ["待機", "gray"],
  playing: ["再生中", "green"],
  paused: ["一時停止", "yellow"],
  ended: ["終了", "blue"],
  fatal: ["エラーで停止", "red"],
} as const;

// 再生位置の表示を更新する。再生中は基準時計から決まる位置が刻々と進む
function usePosition(): number {
  const [pos, setPos] = useState(() => engine.position());
  useEffect(() => {
    const timer = setInterval(() => setPos(engine.position()), 100);
    return () => clearInterval(timer);
  }, []);
  return pos;
}

export function PlaybackPanel() {
  const { live, plan, session, preflight, checking } = useEngine();
  const pos = usePosition();
  const { confirm, element } = useConfirm();
  const [drag, setDrag] = useState<number | null>(null);
  const [preview, setPreview] = useState(false);

  if (!live) return <Text c="dimmed">ライブを選ぶか、新規に作成してください。</Text>;

  const { status } = session;
  const [statusLabel, statusColor] = STATUS_LABELS[status];
  const current = status === "standby" ? null : plan.songs[songIndexAt(plan.songs, pos)];
  const currentIndex = current ? plan.songs.indexOf(current) : -1;
  // 再生中に再生を止める・位置を変える操作は、実行前に確認する（確認の間も再生は続く）
  const guard = (message: string, run: () => void) => (status === "playing" ? confirm(message, run) : run());

  const startSong = (mode: Mode, index: number) => {
    const song = plan.songs[index];
    const label = mode === "live" ? `「${song.name}」から通しで再生します。` : `「${song.name}」だけをリハーサル再生します。`;
    const message = index === currentIndex ? `「${song.name}」を先頭からやり直します。` : `別の曲へ移動して、${label}`;
    guard(message, () => void engine.start(mode, song.itemId));
  };

  return (
    <Stack gap="lg">
      {element}
      <Group>
        <Title order={5}>{live.name}</Title>
        <Badge color={statusColor}>{statusLabel}</Badge>
        {current && (
          <Text size="sm">
            {currentIndex + 1}. {current.name}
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
            全曲の音源・リリック映像・モーション映像が選ばれていて、読み込めるかを確かめます。再生の開始前にも自動で行い、不足があれば開始を止めます。
          </Text>
        </Group>
        {preflight &&
          (preflight.problems.length === 0 ? (
            <Alert color="green">必須の素材はすべてそろっていて、読み込めます。</Alert>
          ) : (
            <Alert color="red" title="必須の素材に不足があります">
              {preflight.problems.map((p) => (
                <Text key={`${p.itemId}-${p.asset}`} size="sm">
                  {p.songName} の{p.asset}: {p.reason}
                </Text>
              ))}
            </Alert>
          ))}
      </Stack>

      <Table verticalSpacing="xs" maw={760}>
        <Table.Tbody>
          {plan.songs.map((song, index) => (
            <Table.Tr key={song.itemId} bg={index === currentIndex ? "var(--mantine-color-dark-6)" : undefined}>
              <Table.Td w={40}>{index + 1}</Table.Td>
              <Table.Td>{song.name}</Table.Td>
              <Table.Td w={80}>{formatTime(song.durationSec * 1000)}</Table.Td>
              <Table.Td w={260}>
                <Group gap="xs" wrap="nowrap">
                  <Button size="compact-xs" disabled={checking} onClick={() => startSong("live", index)}>
                    ここから通し再生
                  </Button>
                  <Button size="compact-xs" variant="light" disabled={checking} onClick={() => startSong("rehearsal", index)}>
                    リハーサル
                  </Button>
                </Group>
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>

      <Stack gap="xs">
        <Title order={5}>出力</Title>
        <OutputsPanel />
      </Stack>

      <Stack gap="xs">
        <Switch size="xs" label="この画面でプレビューする（映像のデコードが増えるので、本番中は切っておく）" checked={preview} onChange={(e) => setPreview(e.currentTarget.checked)} />
        {preview && (
          <Group align="flex-start">
            {(["previewLyric", "previewMotion"] as const).map((role) => (
              <iframe key={role} title={role} src={`/output.html?role=${role}`} style={{ width: 400, height: 250, border: "1px solid var(--mantine-color-dark-4)" }} />
            ))}
          </Group>
        )}
      </Stack>
    </Stack>
  );
}
