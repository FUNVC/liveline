// 曲の拍の設定。BPM、拍の検出、拍全体のずらしを扱う。照明タブ以外でも使うので、一般タブに置く

import { Button, Group, NumberInput, Stack, Text, Title } from "@mantine/core";
import { useConfirm } from "../playback/useConfirm";
import { averageBpm, hasEffects } from "./editing";
import type { LightingDraft } from "./useLightingDraft";

export function BeatSettings({ draft }: { draft: LightingDraft }) {
  const { data } = draft;
  const { confirm, element } = useConfirm();
  const bpm = data ? averageBpm(data.beats) : null;

  const detect = () =>
    data && hasEffects(data) ? confirm("拍を検出し直すと、いまの編集内容は消えます。実行しますか？", draft.detect) : draft.detect();

  return (
    <Stack gap="xs">
      {element}
      <Title order={5}>BPM・拍</Title>
      <Group align="flex-end">
        <NumberInput
          size="xs"
          w={170}
          label="BPM（分かっていれば）"
          description="空なら、音源からテンポも求めます"
          min={30}
          max={300}
          decimalScale={2}
          value={draft.bpm ?? ""}
          onChange={(v) => draft.setBpm(typeof v === "number" ? v : null)}
        />
        <Button size="xs" variant="light" loading={draft.detecting} onClick={detect}>
          拍を検出
        </Button>
        {bpm && (
          <Text size="xs" c="dimmed">
            {data!.beats.length} 拍、平均 {bpm.toFixed(1)} BPM
          </Text>
        )}
      </Group>
      {!data ? (
        <Text size="sm" c="dimmed">
          「拍を検出」で、音源から拍を求めます（AI 環境が要ります）。BPM が分かっていれば入れると、そのテンポの等間隔の拍になります。
        </Text>
      ) : (
        <Group gap="xs" align="center">
          <Text size="xs">拍の起点（全体を動かす）</Text>
          {[-10, -1, 1, 10].map((ms) => (
            <Button key={ms} size="compact-xs" variant="default" onClick={() => draft.shift(ms / 1000)}>
              {ms > 0 ? `+${ms}` : ms} ms
            </Button>
          ))}
          <Button size="compact-xs" variant="light" onClick={draft.alignBarToPlayhead}>
            小節を合わせる
          </Button>
          <Text size="xs" c="dimmed">
            音源を止めた位置が実際の小節の頭のとき、いちばん近い拍を黄色い線（小節の頭）にして、そこに合わせます（ほかの拍も一緒に動きます）。取り消しの履歴は消えます。
          </Text>
        </Group>
      )}
    </Stack>
  );
}
