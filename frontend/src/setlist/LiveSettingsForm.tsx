import { Button, FileButton, Group, Image, SegmentedControl, Stack, Text, TextInput, Title } from "@mantine/core";
import { useEffect, useState } from "react";
import { LIVE_IMAGE_SLOTS, MAX_FADE_SEC, type Live, type LiveImageSlot, type TransitionMode } from "@textalive/shared";
import { api } from "../shared/api";
import { CommitNumber } from "../shared/CommitNumber";
import { notifyError } from "../shared/notify";

const MODES: { value: TransitionMode; label: string }[] = [
  { value: "cut", label: "即時切り替え" },
  { value: "fadeOutIn", label: "黒を経由（フェードアウト／イン）" },
  { value: "crossfade", label: "クロスフェード" },
];

const IMAGE_LABELS: Record<LiveImageSlot, string> = {
  standbyLyric: "開始前（リリック 2 画面）",
  standbyMotion: "開始前（モーション）",
  endLyric: "終了後（リリック 2 画面）",
  endMotion: "終了後（モーション）",
};

const clampSec = (sec: number) => Math.max(0, Math.min(MAX_FADE_SEC, sec));

export function LiveSettingsForm({
  live,
  locked,
  onSave,
  onChange,
}: {
  live: Live;
  locked: boolean;
  onSave: (patch: Partial<Live>) => void;
  onChange: (live: Live) => void;
}) {
  const { settings } = live;
  const { transition } = settings;
  const setTransition = (patch: Partial<Live["settings"]["transition"]>) =>
    onSave({ settings: { ...settings, transition: { ...transition, ...patch } } });

  // 入力途中の名前で保存が走らないよう、Enter かフォーカスを外したときに確定する。空の名前はサーバーが拒否するので戻す
  const [name, setName] = useState(live.name);
  useEffect(() => setName(live.name), [live.name]);
  const commitName = () => {
    const next = name.trim();
    if (next && next !== live.name) onSave({ name: next });
    else setName(live.name);
  };

  const upload = (slot: LiveImageSlot, file: File | null) => {
    if (file) api.putLiveImage(live.id, slot, file).then(onChange).catch(notifyError);
  };

  return (
    <Stack gap="md">
      <Title order={5}>基本設定</Title>
      <TextInput
        size="xs"
        w={300}
        label="ライブ名"
        disabled={locked}
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
        onBlur={commitName}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      />

      <Title order={5} mt="md">
        曲間の切り替え
      </Title>
      <SegmentedControl
        size="xs"
        w="fit-content"
        disabled={locked}
        data={MODES}
        value={transition.mode}
        onChange={(mode) => setTransition({ mode: mode as TransitionMode })}
      />
      <Group>
        <CommitNumber
          label="フェードアウト（秒）"
          width={140}
          step={0.1}
          decimalScale={1}
          value={transition.fadeOutSec}
          disabled={locked || transition.mode !== "fadeOutIn"}
          onCommit={(sec) => setTransition({ fadeOutSec: clampSec(sec) })}
        />
        <CommitNumber
          label="フェードイン（秒）"
          width={140}
          step={0.1}
          decimalScale={1}
          value={transition.fadeInSec}
          disabled={locked || transition.mode === "cut"}
          onCommit={(sec) => setTransition({ fadeInSec: clampSec(sec) })}
        />
      </Group>
      <Text size="xs" c="dimmed">
        切り替えはリリック 2 画面とモーション映像だけに効きます。音源は通常の音量で最後まで再生し、次の曲へそのままつなぎます。
        クロスフェードは、次の曲の冒頭で前の曲の最終フレームが薄れていく方式で、フェードインの時間を使います。
      </Text>

      <Title order={5} mt="md">
        開始前・終了後の画像
      </Title>
      <Group align="flex-end">
        <CommitNumber
          label="終了画像のフェードイン（秒）"
          width={200}
          step={0.1}
          decimalScale={1}
          value={settings.endFadeSec}
          disabled={locked}
          onCommit={(sec) => onSave({ settings: { ...settings, endFadeSec: clampSec(sec) } })}
        />
      </Group>
      <Group align="flex-start" gap="lg">
        {LIVE_IMAGE_SLOTS.map((slot) => {
          const file = settings.images[slot];
          return (
            <Stack key={slot} gap={4} w={200}>
              <Text size="xs">{IMAGE_LABELS[slot]}</Text>
              {file ? <Image src={api.liveImageUrl(live.id, slot, file)} h={90} fit="contain" bg="black" /> : <Text size="xs" c="dimmed">未指定（黒）</Text>}
              <Group gap="xs">
                <FileButton accept="image/png,image/jpeg,image/webp" onChange={(f) => upload(slot, f)}>
                  {(props) => (
                    <Button {...props} size="compact-xs" variant="light" disabled={locked}>
                      {file ? "置き換える" : "選ぶ"}
                    </Button>
                  )}
                </FileButton>
                {file && (
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    color="red"
                    disabled={locked}
                    onClick={() => api.deleteLiveImage(live.id, slot).then(onChange).catch(notifyError)}
                  >
                    外す
                  </Button>
                )}
              </Group>
            </Stack>
          );
        })}
      </Group>
      <Text size="xs" c="dimmed">
        開始前は、ライブを始めるまで表示し続けます。最終曲の終了後は、音声を止めて映像を黒にしてから、終了画像を黒からフェードインして表示し続けます。
        画像は縦横比を保って画面に収め、余白は黒です。
      </Text>
    </Stack>
  );
}
