import { ActionIcon, Button, Group, Stack, Table, Text } from "@mantine/core";
import { IconPlayerPlay } from "@tabler/icons-react";
import { useMemo } from "react";
import type { Project } from "./api";
import { FORCED_DIFF_MS, MOVED_MS, tapsChanged, type Check, type Correction, type ReviewReason } from "./correct";
import { replaceRange, type CharRange } from "./edit";
import { formatTime } from "./format";
import { timingsFromTaps } from "./timingsFromTaps";
import type { useCheckJob } from "./useCheckJob";

const REASON_LABELS: Record<ReviewReason, string> = {
  forced: `歌声の位置と ${FORCED_DIFF_MS}ms 以上違う`,
  moved: `補正で ${MOVED_MS}ms 以上動いた`,
  noOnset: "近くに立ち上がりがない",
};

export function CheckPanel({
  project,
  update,
  job,
  check,
  correction,
  selection,
  playFrom,
  onTap,
}: {
  project: Project;
  update: (patch: Partial<Project>) => void;
  job: ReturnType<typeof useCheckJob>;
  check: Check | null;
  correction: Correction | null;
  selection: CharRange | null;
  playFrom: (sec: number) => void;
  onTap: (phrase: number) => void;
}) {
  const { lyrics, timings } = project;
  const taps = project.taps ?? {};
  const stale = check !== null && tapsChanged(check.taps, taps);
  const created = useMemo(
    () => (lyrics && correction ? timingsFromTaps(lyrics, correction.taps) : null),
    [lyrics, correction],
  );
  if (!lyrics) return <Text c="dimmed">歌詞を取り込むと使えます。</Text>;
  const confirmed = timings?.confirmed;

  const rebuild = () => {
    if (!created) return;
    if (confirmed && !window.confirm("手で直した確定値も含めて、全部を補正したタップから作り直します。")) return;
    update({ timings: { ...timings, confirmed: created.timings } });
  };

  return (
    <Stack gap="md">
      <Group>
        {job.running ? (
          <>
            <Button size="xs" loading>
              {job.stage}
            </Button>
            <Button size="xs" variant="default" onClick={job.cancel}>
              取り消す
            </Button>
          </>
        ) : (
          <Button size="xs" onClick={() => job.start(taps)}>
            歌声で確認
          </Button>
        )}
      </Group>
      <Text size="sm" c="dimmed">
        音源からボーカルを分離し、音の立ち上がりと発声区間を検出して、打った時刻を歌声に合わせて補正します。
        さらに、打った単語の読みを近くの歌声に割り当て、打った時刻と食い違うタップを要確認に出します。
        初回は数分かかります（2 回目以降は数秒です）。結果はタイムラインの「歌声」と「見本タップ（補正後）」の段に出ます。
        プロジェクトには保存しないので、開き直したら、もう一度押してください。
      </Text>
      {stale && <Text size="sm" c="yellow">打ち直したので、もう一度確認してください。</Text>}
      {correction && (
        <>
          <Text size="sm">
            打った時刻の遅れ: 立ち上がりより {correction.latencyMs}ms 遅い（全部のタップから引いています）
          </Text>
          <Text size="sm" fw={600}>
            要確認のタップ: {correction.review.length} 件
          </Text>
          <Table stickyHeader highlightOnHover verticalSpacing={2}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th w={90}>補正後</Table.Th>
                <Table.Th>単語・文字</Table.Th>
                <Table.Th>理由</Table.Th>
                <Table.Th w={50} />
                <Table.Th w={90} />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {correction.review.map((r) => (
                <Table.Tr key={r.key}>
                  <Table.Td ff="monospace">{formatTime(r.ms)}</Table.Td>
                  <Table.Td>{r.text}</Table.Td>
                  <Table.Td>{r.reasons.map((reason) => REASON_LABELS[reason]).join("、")}</Table.Td>
                  <Table.Td>
                    <ActionIcon size="sm" variant="subtle" onClick={() => playFrom(r.ms / 1000 - 1)}>
                      <IconPlayerPlay size={14} />
                    </ActionIcon>
                  </Table.Td>
                  <Table.Td>
                    <Button size="compact-xs" variant="light" onClick={() => onTap(r.phrase)}>
                      打ち直す
                    </Button>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </>
      )}
      <Group>
        {confirmed ? (
          <>
            <Button size="xs" variant="light" disabled={!created} onClick={rebuild}>
              全部作り直す
            </Button>
            <Button
              size="xs"
              variant="light"
              disabled={!created || !selection}
              onClick={() =>
                created && selection && update({ timings: { ...timings, confirmed: replaceRange(confirmed, created.timings, selection) } })
              }
            >
              選択範囲を反映
            </Button>
          </>
        ) : (
          <Button size="xs" disabled={!created} onClick={rebuild}>
            確定値を作る
          </Button>
        )}
        <Text size="sm" c="dimmed">
          {created
            ? `補正したタップから確定値を作ります。${confirmed ? "選択は、確定値の段か出どころの段のブロックをクリックします。" : ""}`
            : "先に「歌声で確認」を押してください。"}
        </Text>
      </Group>
      {created && created.untappedWords > 0 && (
        <Text size="sm" c="yellow">
          打っていない単語が {created.untappedWords} 語あります。確定値では、前後に打った単語の間を文字数で分けます。
        </Text>
      )}
    </Stack>
  );
}
