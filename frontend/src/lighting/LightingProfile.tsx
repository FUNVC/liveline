import { Badge, Button, ColorInput, Group, Slider, Stack, Switch, Table, Text } from "@mantine/core";
import { engine as playback, useEngine } from "../playback/engine";
import { liveHoldsLighting } from "./engine";
import { CommitNumber } from "../shared/CommitNumber";
import { EFFECT_NAMES, type Rgb } from "@textalive/shared";
import { EFFECT_LABELS } from "./effects";
import { FIXTURE_IDS, MAX_ADDRESS, type FixtureId, type FixtureSettings } from "@textalive/shared";
import { duplicateAddresses } from "./fixtures";
import { lighting, useLighting } from "./engine";
import { OutputMonitor } from "./OutputMonitor";

const STATUS_LABELS = {
  closed: ["未接続", "gray"],
  opening: ["接続中", "yellow"],
  open: ["出力中", "green"],
  error: ["エラー", "red"],
} as const;

const toHex = (rgb: Rgb) => "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;

// 照明プロファイル。器具 a〜h の開始アドレス・遅延・フェード、DMX の出力、演出テスト。ライブごとに持ち、そのライブの曲の編集と再生で使う
export function LightingProfile() {
  const { settings, session } = useEngine();
  const { status, error, scene, effect } = useLighting();
  const desktop = window.desktop;
  const open = status === "open";
  const duplicates = duplicateAddresses(settings.fixtures);
  const [statusLabel, statusColor] = STATUS_LABELS[status];

  const setFixture = (id: FixtureId, patch: Partial<FixtureSettings>) =>
    playback.setOutputSettings({ ...settings, fixtures: { ...settings.fixtures, [id]: { ...settings.fixtures[id], ...patch } } });

  return (
    <Stack gap="md">
      <Group>
        <Badge color={statusColor} variant="light">
          {statusLabel}
        </Badge>
        {open ? (
          <Button size="xs" variant="default" onClick={() => lighting.close()}>
            出力を閉じる（消灯）
          </Button>
        ) : (
          <Button size="xs" disabled={!desktop} loading={status === "opening"} onClick={() => lighting.open()}>
            {status === "error" ? "出力を再試行" : "出力を開く"}
          </Button>
        )}
        <Button size="xs" variant="light" disabled={!open} onClick={() => lighting.blackout()}>
          全器具を消灯
        </Button>
      </Group>
      {!desktop && (
        <Text size="xs" c="yellow">
          照明の出力は、デスクトップアプリ（Electron）で開いたときだけ使えます。
        </Text>
      )}
      <OutputMonitor />
      {liveHoldsLighting(session.status) && (
        <Text size="xs" c="yellow">
          ライブの再生中・一時停止中は、照明は再生位置の演出を出します。演出テストと 1 台ずつの点灯は、ライブを停止すると出ます。
        </Text>
      )}
      {error && (
        <Text size="xs" c="red">
          {error}
        </Text>
      )}

      <Stack gap="xs">
        <Text fw={600}>器具の設定</Text>
        <Table verticalSpacing={4} maw={620}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>器具</Table.Th>
              <Table.Th>使う</Table.Th>
              <Table.Th>開始アドレス</Table.Th>
              <Table.Th>遅延（ms）</Table.Th>
              <Table.Th>フェード（ms）</Table.Th>
              <Table.Th>確認</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {FIXTURE_IDS.map((id) => {
              const { address, delayMs, fadeMs } = settings.fixtures[id];
              const lit = scene.kind === "single" && scene.id === id;
              return (
                <Table.Tr key={id}>
                  <Table.Td>{id}</Table.Td>
                  <Table.Td>
                    <Switch checked={address !== null} onChange={(e) => setFixture(id, { address: e.currentTarget.checked ? 1 : null })} />
                  </Table.Td>
                  <Table.Td>
                    {address !== null && (
                      <>
                        <CommitNumber
                          width={90}
                          step={1}
                          decimalScale={0}
                          value={address}
                          onCommit={(v) => setFixture(id, { address: Math.min(MAX_ADDRESS, Math.max(1, Math.round(v))) })}
                        />
                        {duplicates.has(id) && (
                          <Text size="xs" c="red">
                            ほかの器具と重複
                          </Text>
                        )}
                      </>
                    )}
                  </Table.Td>
                  <Table.Td>
                    {address !== null && (
                      <CommitNumber
                        width={90}
                        step={1}
                        decimalScale={0}
                        value={delayMs}
                        onCommit={(v) => setFixture(id, { delayMs: Math.max(0, v) })}
                      />
                    )}
                  </Table.Td>
                  <Table.Td>
                    {address !== null && (
                      <CommitNumber
                        width={90}
                        step={10}
                        decimalScale={0}
                        value={fadeMs}
                        onCommit={(v) => setFixture(id, { fadeMs: Math.max(0, v) })}
                      />
                    )}
                  </Table.Td>
                  <Table.Td>
                    {address !== null && (
                      <Button size="compact-xs" variant={lit ? "filled" : "light"} disabled={!open} onClick={() => lighting.lightOne(id)}>
                        この器具だけ点灯
                      </Button>
                    )}
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
        <Text size="xs" c="dimmed">
          開始アドレスは、器具本体で設定した値に合わせます（モードは d 系、設定後に ENTER で保存）。遅延は、値を送ってから光るまでの遅れで、その分だけ先の時刻の値を送って補います。
          フェードは、値の変化をなだらかにする時間で、値の変化に内蔵のフェードがかかる器具と見た目を揃えるために使います。内蔵のフェードがある器具は 0、ない器具は内蔵の長さに合わせます（配線確認と同期確認の点灯にはかけません）。
          並び順は a→h で、チェイスなどはこの順を左から右として動かします。このライブの設定として保存します。
        </Text>
      </Stack>

      <Stack gap="xs">
        <Text fw={600}>演出テスト</Text>
        <Group gap="xs">
          {EFFECT_NAMES.map((name) => (
            <Button
              key={name}
              size="xs"
              disabled={!open}
              variant={scene.kind === "effect" && scene.effect.name === name ? "filled" : "light"}
              onClick={() => lighting.selectEffect(name)}
            >
              {EFFECT_LABELS[name]}
            </Button>
          ))}
        </Group>
        <Group align="flex-end" gap="lg">
          <Stack gap={2} w={220}>
            <Text size="xs">速さ（回/秒）: {effect.speed}</Text>
            <Slider min={0.05} max={5} step={0.05} value={effect.speed} onChange={(speed) => lighting.setEffect({ speed })} />
          </Stack>
          <Stack gap={2} w={220}>
            <Text size="xs">明るさ: {effect.brightness}</Text>
            <Slider min={0} max={1} step={0.01} value={effect.brightness} onChange={(brightness) => lighting.setEffect({ brightness })} />
          </Stack>
          <ColorInput
            size="xs"
            label="色（レインボーでは使わない）"
            w={200}
            format="hex"
            value={toHex(effect.color)}
            onChange={(hex) => /^#[0-9a-f]{6}$/i.test(hex) && lighting.setEffect({ color: fromHex(hex) })}
          />
        </Group>
      </Stack>
    </Stack>
  );
}
