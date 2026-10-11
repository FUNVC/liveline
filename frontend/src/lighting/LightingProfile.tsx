import { Badge, Button, Group, Stack, Switch, Table, Text } from "@mantine/core";
import { engine as playback, useEngine } from "../playback/engine";
import { liveHoldsLighting } from "./engine";
import { CommitNumber } from "../shared/CommitNumber";
import { EffectControls } from "./EffectControls";
import { FIXTURE_IDS, LIGHT_GROUPS, MAX_ADDRESS, type FixtureId, type FixtureSettings } from "@liveline/shared";
import { duplicateAddresses, fadedFixtures, fadeTiming } from "./fixtures";
import { lighting, useLighting } from "./engine";
import { OutputMonitor } from "./OutputMonitor";
import { RIG } from "./rig";

const STATUS_LABELS = {
  closed: ["未接続", "gray"],
  opening: ["接続中", "yellow"],
  open: ["出力中", "green"],
  error: ["エラー", "red"],
} as const;

// 照明設定。器具 a〜h の開始アドレス・遅延・フェード、DMX の出力、演出テスト。ライブごとに持ち、そのライブの曲の編集と再生で使う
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
      <Stack gap="xs">
        <Text fw={600}>ライトのオン／オフ</Text>
        {LIGHT_GROUPS.map((group) => (
          <Switch
            key={group}
            label={RIG[group].label}
            checked={settings.lightingEnabled[group]}
            onChange={(e) => playback.setOutputSettings({ ...settings, lightingEnabled: { ...settings.lightingEnabled, [group]: e.currentTarget.checked } })}
          />
        ))}
        <Text size="xs" c="dimmed">オフにしたライトは、プレビュー・出力で消灯します。映像に焼き込まれた照明には反映されません。</Text>
      </Stack>
      <OutputMonitor />
      <CommitNumber
        width={120}
        label="リリックビデオの明るさ"
        suffix="%"
        step={5}
        decimalScale={0}
        value={Math.round(settings.lyricBrightness * 100)}
        onCommit={(v) => playback.setOutputSettings({ ...settings, lyricBrightness: Math.min(100, Math.max(0, v)) / 100 })}
      />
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
        <Switch
          label="フェード補正"
          description="入れると、器具ごとのフェードの分だけ、値の変化をなだらかにして出します。切ると、フェードは使いません"
          checked={settings.fadeCorrection}
          onChange={(e) => playback.setOutputSettings({ ...settings, fadeCorrection: e.currentTarget.checked })}
        />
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
          フェードは、値の変化をなだらかにする時間で（フェード補正を切っているときは使いません）、値の変化に内蔵のフェードがかかる器具と見た目を揃えるために使います。内蔵のフェードがある器具は 0、ない器具は内蔵の長さに合わせます（配線確認と同期確認の点灯にはかけません）。
          並び順は a→h で、チェイスなどはこの順を左から右として動かします。このライブの設定として保存します。
        </Text>
      </Stack>

      <Stack gap="xs">
        <Text fw={600}>演出テスト</Text>
        <EffectControls
          effect={effect}
          disabled={!open}
          onChange={(patch) => lighting.setEffect(patch)}
          extraPulse
          speed={{ unit: "回/秒", min: 0.05, max: 5, step: 0.05 }}
          timing={{ unitMs: 1000, ...fadeTiming(fadedFixtures(settings)) }}
        />
      </Stack>
    </Stack>
  );
}
