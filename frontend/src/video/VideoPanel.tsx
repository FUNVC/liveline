import { Group, NativeSelect, SegmentedControl, Stack, Text } from "@mantine/core";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { Project } from "../shared/api";
import { notifyError } from "../shared/notify";
import { ASPECTS, DEFAULT_VIDEO, FONTS, PRESETS, type AspectId, type FontId, type PresetId, type Resolution, type VideoSettings } from "../shared/presets";
import { VideoExport } from "./VideoExport";
import { LyricRenderer } from "./renderer";
import { buildScene } from "./scene";

export function VideoPanel({
  project,
  update,
  audioRef,
}: {
  project: Project;
  update: (patch: Partial<Project>) => void;
  audioRef: RefObject<HTMLAudioElement | null>;
}) {
  const settings = project.video ?? DEFAULT_VIDEO;
  const hostRef = useRef<HTMLDivElement>(null);
  const [renderer, setRenderer] = useState<LyricRenderer | null>(null);

  const { lyrics, timings } = project;
  const scene = useMemo(
    () => buildScene(lyrics!, timings!.confirmed, project.chorusSections ?? [], project.alignment),
    [lyrics, timings, project.chorusSections, project.alignment],
  );

  const set = (patch: Partial<VideoSettings>) => update({ video: { ...settings, ...patch } });

  // 設定・歌詞・タイミングが変わったら描画器を作り直す
  useEffect(() => {
    let cancelled = false;
    let created: LyricRenderer | null = null;
    LyricRenderer.create(scene, settings)
      .then((r) => {
        if (cancelled) return r.destroy();
        created = r;
        hostRef.current?.replaceChildren(r.canvas);
        setRenderer(r);
      })
      .catch(notifyError);
    return () => {
      cancelled = true;
      created?.destroy();
      setRenderer(null);
    };
  }, [scene, settings.preset, settings.font, settings.aspect, settings.resolution]);

  // 再生位置が変わったときと、描画器ができたときに描く
  useEffect(() => {
    if (!renderer) return;
    let id = 0;
    let last = NaN;
    const tick = () => {
      const ms = (audioRef.current?.currentTime ?? 0) * 1000;
      if (ms !== last) {
        last = ms;
        renderer.render(ms);
      }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [renderer, audioRef]);

  return (
    <Group align="flex-start" gap="xl" wrap="nowrap">
      <Stack gap="sm" w={260} style={{ flexShrink: 0 }}>
        <NativeSelect
          size="xs"
          label="プリセット"
          value={settings.preset}
          data={Object.entries(PRESETS).map(([value, p]) => ({ value, label: p.name }))}
          onChange={(e) => set({ preset: e.currentTarget.value as PresetId, font: undefined })}
        />
        <NativeSelect
          size="xs"
          label="フォント"
          value={settings.font ?? PRESETS[settings.preset].font}
          data={Object.entries(FONTS).map(([value, f]) => ({ value, label: f.label }))}
          onChange={(e) => set({ font: e.currentTarget.value as FontId })}
        />
        <div>
          <Text size="xs" fw={500}>
            画面の比率
          </Text>
          <SegmentedControl
            size="xs"
            fullWidth
            value={settings.aspect}
            data={Object.entries(ASPECTS).map(([value]) => ({ value, label: value }))}
            onChange={(v) => set({ aspect: v as AspectId })}
          />
        </div>
        <div>
          <Text size="xs" fw={500}>
            解像度（短辺）
          </Text>
          <SegmentedControl
            size="xs"
            fullWidth
            value={String(settings.resolution)}
            data={[
              { value: "540", label: "540p" },
              { value: "720", label: "720p" },
              { value: "1080", label: "1080p" },
              { value: "1200", label: "1200p" },
            ]}
            onChange={(v) => set({ resolution: Number(v) as Resolution })}
          />
        </div>
        <div>
          <Text size="xs" fw={500}>
            フレームレート
          </Text>
          <SegmentedControl
            size="xs"
            fullWidth
            value={String(settings.fps)}
            data={[
              { value: "30", label: "30fps" },
              { value: "60", label: "60fps" },
            ]}
            onChange={(v) => set({ fps: Number(v) as 30 | 60 })}
          />
        </div>
        <VideoExport project={project} scene={scene} settings={settings} />
        <Text size="xs" c="dimmed">
          再生すると歌詞が映像として出ます。プレビューと書き出しで同じフォント・描画を使います。
        </Text>
      </Stack>
      <div
        ref={hostRef}
        // 縦長でも収まるよう、キャンバスを表示領域に合わせて縮小する
        style={{ flex: 1, minWidth: 0, display: "flex", justifyContent: "center" }}
        className="video-preview"
      />
    </Group>
  );
}
