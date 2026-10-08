import { Stack, Text } from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import { notifyError } from "../shared/notify";
import { listAudioOutputs } from "./audioDriver";
import { engine, useEngine } from "./engine";

// この dB 以下は 0 として、メーターの長さにする
const FLOOR_DB = -60;

const barLength = (peak: number) => Math.max(0, Math.min(1, 1 + (20 * Math.log10(Math.max(peak, 1e-6))) / -FLOOR_DB));

// 出力している音の左右のレベルと、出力先
export function AudioMeter() {
  const covers = useRef<(HTMLDivElement | null)[]>([]);
  const { settings } = useEngine();
  const [outputs, setOutputs] = useState<{ id: string; label: string }[]>([]);
  const device = settings.audioDeviceId ? (outputs.find((d) => d.id === settings.audioDeviceId)?.label ?? "選択中の出力先") : "OS の既定";

  useEffect(() => {
    listAudioOutputs().then(setOutputs).catch(notifyError);
  }, []);

  useEffect(() => {
    let id = 0;
    const tick = () => {
      engine.audioLevels().forEach((peak, i) => {
        const cover = covers.current[i];
        if (cover) cover.style.width = `${(1 - barLength(peak)) * 100}%`;
      });
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, []);

  return (
    <Stack gap={4} w={220}>
      <Text size="xs" c="dimmed">
        音声出力: {device}
      </Text>
      {["L", "R"].map((label, i) => (
        <div key={label} style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Text size="xs" c="dimmed" w={10}>
            {label}
          </Text>
          {/* 色のついた帯を、レベルより上の部分だけ暗い板で隠す */}
          <div style={{ flex: 1, height: 10, borderRadius: 2, overflow: "hidden", position: "relative", background: "linear-gradient(90deg, #2f9e44 70%, #fab005 85%, #e03131)" }}>
            <div
              ref={(el) => {
                covers.current[i] = el;
              }}
              style={{ position: "absolute", top: 0, right: 0, bottom: 0, width: "100%", background: "#222" }}
            />
          </div>
        </div>
      ))}
    </Stack>
  );
}
