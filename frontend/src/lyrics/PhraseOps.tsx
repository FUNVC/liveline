import { ActionIcon } from "@mantine/core";
import { IconCut, IconLink } from "@tabler/icons-react";

// 単語と単語の間に置く、フレーズを分けるボタン
export function SplitButton({ onClick }: { onClick: () => void }) {
  return (
    <ActionIcon size="sm" variant="light" mx={2} title="ここでフレーズを分ける" onClick={onClick}>
      <IconCut size={14} />
    </ActionIcon>
  );
}

// 次のフレーズと 1 つにするボタン
export function MergeButton({ onClick }: { onClick: () => void }) {
  return (
    <ActionIcon size="sm" variant="light" title="次のフレーズと結合する" onClick={onClick}>
      <IconLink size={14} />
    </ActionIcon>
  );
}
