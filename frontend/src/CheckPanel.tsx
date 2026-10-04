import { ActionIcon, Button, Collapse, Group, Stack, Table, Text } from "@mantine/core";
import { IconCheck, IconPlayerPlay } from "@tabler/icons-react";
import { useMemo, useState } from "react";
import type { Project } from "./api";
import { FORCED_DIFF_MS, MOVED_MS, tapsChanged, type Check, type Correction, type ReviewItem, type ReviewReason } from "./correct";
import { replaceRange, units, type CharRange } from "./edit";
import { formatTime } from "./format";
import { timingsFromTaps } from "./timingsFromTaps";
import type { useCheckJob } from "./useCheckJob";

const REASON_LABELS: Record<ReviewReason, string> = {
  forced: `歌声の位置と ${FORCED_DIFF_MS}ms 以上違う`,
  moved: `補正で ${MOVED_MS}ms 以上動いた`,
  noOnset: "近くに立ち上がりがない",
};

// 全体の遅れを引いたあとに、さらに立ち上がりへ動かした量
const signedMs = (ms: number) => `${ms > 0 ? "+" : ""}${ms}ms`;

export function CheckPanel({
  project,
  update,
  job,
  check,
  correction,
  selection,
  onSelect,
  playFrom,
  onTap,
}: {
  project: Project;
  update: (patch: Partial<Project>) => void;
  job: ReturnType<typeof useCheckJob>;
  check: Check | null;
  correction: Correction | null;
  selection: CharRange | null;
  onSelect: (range: CharRange) => void;
  playFrom: (sec: number) => void;
  onTap: (phrase: number) => void;
}) {
  const { lyrics, timings } = project;
  const taps = project.taps ?? {};
  const stale = check !== null && tapsChanged(check.taps, taps);
  // 「反映しない」にしたタップの、そのときの打った時刻。打ち直して時刻が変わったら、また要確認に戻る
  const [skipped, setSkipped] = useState<Record<string, number>>({});
  const [showSkipped, setShowSkipped] = useState(false);
  const [showNoOnset, setShowNoOnset] = useState(false);
  const created = useMemo(() => (lyrics && correction ? timingsFromTaps(lyrics, correction.taps) : null), [lyrics, correction]);
  // 要確認の行を選ぶと、その単語全体が選択範囲になる
  const wordRange = (key: string): CharRange => {
    const [pi, wi] = key.split("-").map(Number);
    return units(lyrics!).at(pi)!.words[wi];
  };
  if (!lyrics) return <Text c="dimmed">歌詞を取り込むと使えます。</Text>;
  const confirmed = timings?.confirmed;
  // 要確認の行の単語が、確定値にすでに補正後の値で入っているか（元に戻すと、また要確認に出る）
  const reflected = (key: string) => {
    if (!confirmed || !created) return false;
    const { from, to } = wordRange(key);
    return confirmed.slice(from, to).every((t, i) => t[0] === created.timings[from + i][0] && t[1] === created.timings[from + i][1]);
  };
  // 立ち上がりがないだけの行は、機械で確かめられなかったという参考なので、反映しない行とは別の閉じた一覧にまとめる
  const pending = (correction?.review ?? []).filter((r) => !reflected(r.key));
  const isNoOnsetOnly = (r: ReviewItem) => r.reasons.every((reason) => reason === "noOnset");
  const isSet = (r: ReviewItem) => skipped[r.key] === taps[r.key] || isNoOnsetOnly(r);
  const mainReview = pending.filter((r) => !isSet(r));
  const noOnsetOnly = pending.filter(isNoOnsetOnly);
  const skippedReview = pending.filter((r) => !isNoOnsetOnly(r) && isSet(r));
  // 追加の補正が小さいもの（「補正で動いた」が付かないもの）
  const small = mainReview.filter((r) => !r.reasons.includes("moved"));
  const isSelected = (key: string) => {
    if (!selection) return false;
    const r = wordRange(key);
    return r.from === selection.from && r.to === selection.to;
  };

  const rebuild = () => {
    if (created) update({ timings: { ...timings, confirmed: created.timings } });
  };

  // 要確認の行の単語を、補正後の値で確定値に入れる
  const reflect = (rows: ReviewItem[]) => {
    if (!confirmed || !created) return;
    const next = rows.reduce((base, r) => replaceRange(base, created.timings, wordRange(r.key)), confirmed);
    update({ timings: { ...timings, confirmed: next } });
  };

  // 固定ヘッダーは、スクロールする親の余白（p="md"）の内側に張り付くので、その分を打ち消して上端に付ける
  const reviewTable = (rows: ReviewItem[]) => (
    <Table stickyHeader stickyHeaderOffset="calc(var(--mantine-spacing-md) * -1)" highlightOnHover verticalSpacing={2}>
      <Table.Thead>
        <Table.Tr>
          <Table.Th w={90}>補正前</Table.Th>
          <Table.Th w={90}>補正後</Table.Th>
          <Table.Th w={90}>追加の補正幅</Table.Th>
          <Table.Th>単語・文字</Table.Th>
          <Table.Th>理由</Table.Th>
          <Table.Th w={50} />
          <Table.Th w={230} />
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {rows.map((r) => (
          <Table.Tr
            key={r.key}
            style={{ cursor: "pointer" }}
            bg={isSelected(r.key) ? "var(--mantine-color-blue-light)" : undefined}
            onClick={() => onSelect(wordRange(r.key))}
          >
            <Table.Td ff="monospace">{formatTime(taps[r.key])}</Table.Td>
            <Table.Td ff="monospace">{formatTime(r.ms)}</Table.Td>
            <Table.Td ff="monospace">{signedMs(r.ms - Math.max(taps[r.key] - correction!.latencyMs, 0))}</Table.Td>
            <Table.Td>{r.text}</Table.Td>
            <Table.Td>{r.reasons.map((reason) => REASON_LABELS[reason]).join("、")}</Table.Td>
            <Table.Td>
              <ActionIcon
                size="sm"
                variant="subtle"
                onClick={(e) => {
                  e.stopPropagation();
                  playFrom(r.ms / 1000 - 1);
                }}
              >
                <IconPlayerPlay size={14} />
              </ActionIcon>
            </Table.Td>
            <Table.Td>
              <Group gap={4} wrap="nowrap">
                {confirmed && (
                  <Button
                    size="compact-xs"
                    variant="light"
                    color="green"
                    leftSection={<IconCheck size={12} />}
                    onClick={(e) => {
                      e.stopPropagation();
                      reflect([r]);
                    }}
                  >
                    反映
                  </Button>
                )}
                {confirmed && !isSet(r) && (
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    color="gray"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSkipped((prev) => ({ ...prev, [r.key]: taps[r.key] }));
                    }}
                  >
                    反映しない
                  </Button>
                )}
                <Button
                  size="compact-xs"
                  variant="light"
                  onClick={(e) => {
                    e.stopPropagation();
                    onTap(r.phrase);
                  }}
                >
                  打ち直す
                </Button>
              </Group>
            </Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );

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
        さらに、打った単語の読みを近くの歌声に割り当て、打った時刻と食い違うタップを要確認に出します。 初回は数分かかります（2
        回目以降は数秒です）。結果はタイムラインの「歌声」と「見本タップ（補正後）」の段に出ます。
        プロジェクトには保存しないので、開き直したら、もう一度押してください。
      </Text>
      {stale && (
        <Text size="sm" c="yellow">
          打ち直したので、もう一度確認してください。
        </Text>
      )}
      {correction && (
        <>
          <Text size="sm">打った時刻の遅れ: 立ち上がりより {correction.latencyMs}ms 遅い（全部のタップから引いています）</Text>
          <Text size="sm" fw={600}>
            要確認のタップ: {mainReview.length} 件
          </Text>
          {confirmed && (
            <Button size="xs" variant="light" w="fit-content" disabled={small.length === 0} onClick={() => reflect(small)}>
              補正が {MOVED_MS}ms 未満の {small.length} 件をまとめて反映
            </Button>
          )}
          {reviewTable(mainReview)}
          {skippedReview.length > 0 && (
            <>
              <Button size="compact-xs" variant="subtle" w="fit-content" onClick={() => setShowSkipped((v) => !v)}>
                反映しないタップ: {skippedReview.length} 件 {showSkipped ? "▲" : "▼"}
              </Button>
              <Collapse expanded={showSkipped}>{reviewTable(skippedReview)}</Collapse>
            </>
          )}
          {noOnsetOnly.length > 0 && (
            <>
              <Button size="compact-xs" variant="subtle" w="fit-content" onClick={() => setShowNoOnset((v) => !v)}>
                近くに立ち上がりがないタップ（参考）: {noOnsetOnly.length} 件 {showNoOnset ? "▲" : "▼"}
              </Button>
              <Collapse expanded={showNoOnset}>{reviewTable(noOnsetOnly)}</Collapse>
            </>
          )}
        </>
      )}
      <Group>
        {confirmed ? (
          <>
            <Button
              size="xs"
              variant="light"
              disabled={!created || !selection}
              onClick={() =>
                created &&
                selection &&
                update({
                  timings: {
                    ...timings,
                    confirmed: replaceRange(confirmed, created.timings, selection),
                  },
                })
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
            ? `補正したタップから確定値を作ります。${confirmed ? "選択は、要確認の行か、確定値の段・出どころの段のブロックをクリックします。" : ""}`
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
