import { Group, Stack, Switch, Title } from "@mantine/core";
import { useState } from "react";
import { useEngine } from "./engine";
import { OutputsPanel } from "./OutputsPanel";

// 再生の設定（出力先とプレビュー）。再生の操作はセットリストの画面にある
export function PlaybackPanel() {
  const { live } = useEngine();
  const [preview, setPreview] = useState(false);

  if (!live) return null;

  return (
    <Stack gap="lg">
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
