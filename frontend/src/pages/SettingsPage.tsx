import { Stack, Tabs, Text } from "@mantine/core";
import { LightingProfile } from "../lighting/LightingProfile";
import { usePageTitle } from "../pageTitle";

// アプリ全体の設定。ライブや曲によらず、このPCで使う設定を置く
export function SettingsPage() {
  usePageTitle("設定", "アプリ全体");
  return (
    <Tabs defaultValue="lighting" style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
      <Tabs.List px="md">
        <Tabs.Tab value="lighting">照明プロファイル</Tabs.Tab>
      </Tabs.List>
      <Tabs.Panel value="lighting" p="md" style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
        <Stack gap="md">
          <Text size="sm" c="dimmed">
            照明器具の設定と DMX の出力は、アプリ全体で 1 つを使います。ライブの再生と、曲の照明タブの確認は、ここで開いた出力を使います。
          </Text>
          <LightingProfile />
        </Stack>
      </Tabs.Panel>
    </Tabs>
  );
}
