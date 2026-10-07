import { NativeSelect, Text } from "@mantine/core";
import { LATEST_VERSION, type AssetVersion } from "@liveline/shared";

// 本番で使うバージョンの選択（最新・各バージョン・未選択）
export function VersionSelect<T extends AssetVersion>({
  disabled,
  versions,
  selected,
  onSelect,
  describe,
  unselectedLabel = "未選択",
}: {
  disabled: boolean;
  versions: T[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  describe: (version: T) => string;
  unselectedLabel?: string;
}) {
  const newest = versions[versions.length - 1];
  return (
    <>
      <NativeSelect
        size="xs"
        w={420}
        disabled={disabled}
        value={selected ?? ""}
        data={[
          { value: "", label: versions.length === 0 ? "バージョンがありません" : unselectedLabel },
          ...(newest ? [{ value: LATEST_VERSION, label: `最新（${describe(newest)}）` }] : []),
          ...[...versions].reverse().map((v) => ({ value: v.id, label: describe(v) })),
        ]}
        onChange={(e) => onSelect(e.currentTarget.value || null)}
      />
      {selected && selected !== LATEST_VERSION && newest && selected !== newest.id && (
        <Text size="xs" c="dimmed">
          より新しいバージョンがあります
        </Text>
      )}
    </>
  );
}
