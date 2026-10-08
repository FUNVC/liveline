import { Text } from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import { notifyError } from "../shared/notify";
import { listAudioOutputs } from "./audioDriver";
import { engine, useEngine } from "./engine";

// この dB 以下は 0 として、メーターの長さにする
const FLOOR_DB = -60;

const barLength = (peak: number) => Math.max(0, Math.min(1, 1 + (20 * Math.log10(Math.max(peak, 1e-6))) / -FLOOR_DB));

// 出力している音の左右のレベルと、出力先。置かれた場所の高さいっぱいに縦のメーターを出す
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
        if (cover) cover.style.height = `${(1 - barLength(peak)) * 100}%`;
      });
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, []);

  return (
    <div style={{ width: 96, boxSizing: "border-box", border: "1px solid var(--mantine-color-dark-4)", padding: 6, display: "flex", flexDirection: "column", gap: 4 }}>
      <Text size="xs" c="dimmed" title={device} truncate>
        {device}
      </Text>
      <div style={{ flex: 1, minHeight: 60, display: "flex", gap: 6, justifyContent: "center" }}>
        {["L", "R"].map((label, i) => (
          <div key={label} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 2 }}>
            {/* 色のついた帯を、レベルより上の部分だけ暗い板で隠す */}
            <div style={{ flex: 1, width: 16, overflow: "hidden", position: "relative", background: "linear-gradient(0deg, #2f9e44 70%, #fab005 85%, #e03131)" }}>
              <div
                ref={(el) => {
                  covers.current[i] = el;
                }}
                style={{ position: "absolute", top: 0, left: 0, right: 0, height: "100%", background: "#222" }}
              />
            </div>
            <Text size="xs" c="dimmed">
              {label}
            </Text>
          </div>
        ))}
      </div>
    </div>
  );
}
