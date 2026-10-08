import { Badge, Button, Group, NativeSelect, Stack, Table, Text } from "@mantine/core";
import { useEffect, useState } from "react";
import { listAudioOutputs } from "./audioDriver";
import type { DisplayInfo } from "./desktop";
import { engine, useDrift, useEngine } from "./engine";
import { CommitNumber } from "../shared/CommitNumber";
import { notifyError } from "../shared/notify";
import { OUTPUT_ROLES } from "@liveline/shared";
import { ROLE_LABELS } from "./protocol";

export function OutputsPanel() {
  const { settings, outputs, session, syncTesting } = useEngine();
  const drift = useDrift();
  const [displays, setDisplays] = useState<DisplayInfo[]>([]);
  const [audioOutputs, setAudioOutputs] = useState<{ id: string; label: string }[]>([]);
  // 再生中は出力先を変えられない。映像のタイミング補正は、再生しながら聞き見て合わせるので変えられる
  const locked = session.status === "playing";
  const desktop = window.desktop;

  const refresh = () => {
    desktop?.listDisplays().then(setDisplays).catch(notifyError);
    listAudioOutputs().then(setAudioOutputs).catch(notifyError);
  };
  useEffect(refresh, []);

  return (
    <Stack gap="sm">
      <Group>
        <Button size="xs" variant="light" onClick={refresh}>
          ディスプレイ・音声出力を再取得
        </Button>
        <Button size="xs" disabled={locked || !desktop} onClick={() => engine.openOutputs()}>
          出力ウィンドウを開く
        </Button>
        <Button size="xs" variant="default" disabled={locked || !desktop} onClick={() => engine.closeOutputs()}>
          閉じる
        </Button>
      </Group>
      {!desktop && (
        <Text size="xs" c="yellow">
          別画面への出力は、デスクトップアプリ（Electron）で開いたときだけ使えます。
        </Text>
      )}
      <Table verticalSpacing={4} maw={760}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>出力</Table.Th>
            <Table.Th>ディスプレイ</Table.Th>
            <Table.Th>映像の補正（ms）</Table.Th>
            <Table.Th>状態</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {OUTPUT_ROLES.map((role) => {
            const status = outputs[role];
            const opened = settings.displayIds[role] !== null;
            return (
              <Table.Tr key={role}>
                <Table.Td>{ROLE_LABELS[role]}</Table.Td>
                <Table.Td>
                  <NativeSelect
                    size="xs"
                    disabled={locked}
                    value={settings.displayIds[role] ?? ""}
                    data={[
                      { value: "", label: "割り当てなし" },
                      ...displays.map((d) => ({
                        value: d.id,
                        label: `${d.label} ${d.width}×${d.height} @${d.refreshRate}Hz${d.isPrimary ? "（メイン）" : ""}`,
                      })),
                      // 外れているディスプレイの割り当ても残す（再接続で自動復帰するため）
                      ...(settings.displayIds[role] && !displays.some((d) => d.id === settings.displayIds[role])
                        ? [{ value: settings.displayIds[role]!, label: "（接続されていないディスプレイ）" }]
                        : []),
                    ]}
                    onChange={(e) =>
                      engine.setOutputSettings({
                        ...settings,
                        displayIds: { ...settings.displayIds, [role]: e.currentTarget.value || null },
                      })
                    }
                  />
                </Table.Td>
                <Table.Td>
                  <CommitNumber
                    width={90}
                    step={1}
                    decimalScale={0}
                    value={settings.offsetsMs[role]}
                    onCommit={(ms) => engine.setOutputSettings({ ...settings, offsetsMs: { ...settings.offsetsMs, [role]: ms } })}
                  />
                </Table.Td>
                <Table.Td>
                  <Group gap="xs" wrap="nowrap">
                    {!opened ? (
                      <Badge color="gray" variant="light">未使用</Badge>
                    ) : status.error ? (
                      <Badge color="red">エラー</Badge>
                    ) : status.connected ? (
                      <Badge color="green" variant="light">出力中</Badge>
                    ) : (
                      <Badge color="yellow" variant="light">未接続</Badge>
                    )}
                    {opened && (status.error || !status.connected) && (
                      <Button size="compact-xs" variant="light" onClick={() => engine.retryOutput(role)}>
                        この出力を再試行
                      </Button>
                    )}
                  </Group>
                  {status.error && (
                    <Text size="xs" c="red">
                      {status.error}
                    </Text>
                  )}
                </Table.Td>
              </Table.Tr>
            );
          })}
        </Table.Tbody>
      </Table>
      <Text size="xs" c="dimmed">
        補正は、音声に対して映像を進める量です。プロジェクターなど映像の表示が遅い機器は、プラスにして合わせます。
        開始・再開・シーク・曲切り替えでも維持され、音声の基準時計と曲の長さは変わりません。このライブの設定として保存し、エクスポートにも入ります。別の PC では画面と音声の出力先を選び直してください。
      </Text>
      <Group align="flex-end">
        <NativeSelect
          size="xs"
          w={320}
          label="音声の出力先"
          disabled={locked}
          value={settings.audioDeviceId ?? ""}
          data={[{ value: "", label: "OS の既定" }, ...audioOutputs.filter((d) => d.id !== "default").map((d) => ({ value: d.id, label: d.label }))]}
          onChange={(e) => engine.setOutputSettings({ ...settings, audioDeviceId: e.currentTarget.value || null })}
        />
        <Button
          size="xs"
          variant="light"
          loading={syncTesting}
          disabled={session.status !== "standby"}
          onClick={() => engine.startSyncTest()}
        >
          同期確認のテスト再生
        </Button>
      </Group>
      <Text size="xs" c="dimmed">
        選んだ音声出力から短い音を 1 秒おきに 5 回鳴らし、同じ時刻に映像 3 出力を白く点滅させます。実際の機器で見聞きしながら補正を手で調整してください（遅延は自動では測りません）。
        照明設定で照明の出力を開いておくと、設定した全器具も同じ時刻に白く点滅します。待機中にだけ使えます。
      </Text>
      <Group justify="space-between" maw={760}>
        <Text size="sm" fw={500}>
          映像のずれ（再生中に出力ウィンドウが測定）
        </Text>
        <Button size="compact-xs" variant="default" onClick={() => engine.resetDrift()}>
          集計をリセット
        </Button>
      </Group>
      <Table verticalSpacing={4} maw={760}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>出力</Table.Th>
            <Table.Th>フレーム数</Table.Th>
            <Table.Th>最大（ms）</Table.Th>
            <Table.Th>95%（ms）</Table.Th>
            <Table.Th>1 フレーム超</Table.Th>
            <Table.Th>補正シーク</Table.Th>
            <Table.Th>落ちたフレーム</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {OUTPUT_ROLES.map((role) => {
            const d = drift[role];
            return (
              <Table.Tr key={role}>
                <Table.Td>{ROLE_LABELS[role]}</Table.Td>
                {d ? (
                  <>
                    <Table.Td>{d.count}</Table.Td>
                    <Table.Td>{d.maxAbsMs.toFixed(1)}</Table.Td>
                    <Table.Td>{d.p95AbsMs.toFixed(1)}</Table.Td>
                    <Table.Td>{d.count ? ((d.overFrameCount / d.count) * 100).toFixed(2) : "0"}%</Table.Td>
                    <Table.Td>{d.seekCount}</Table.Td>
                    <Table.Td>
                      {d.droppedFrames} / {d.totalFrames}
                    </Table.Td>
                  </>
                ) : (
                  <Table.Td colSpan={6}>
                    <Text size="xs" c="dimmed">
                      未接続
                    </Text>
                  </Table.Td>
                )}
              </Table.Tr>
            );
          })}
        </Table.Tbody>
      </Table>
      <Text size="xs" c="dimmed">
        音声の基準時計から決めた位置と、出力ウィンドウが実際に表示した映像の位置の差です。補正（ms）を足したあとの位置と比べます。
        PC の中での追従の精度を見るもので、プロジェクターなど機器そのものの表示遅延は含みません。そちらは同期確認のテスト再生で合わせてください。開始・シーク直後の 2 秒は集計に入れません。
      </Text>
    </Stack>
  );
}
