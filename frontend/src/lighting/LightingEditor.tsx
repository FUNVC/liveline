import { Badge, Button, ColorInput, Group, NativeSelect, Slider, Stack, Text, TextInput } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { EFFECT_NAMES, type Effect, type LightingData, type LightingVersion, type Rgb } from "@textalive/shared";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useConfirm } from "../playback/useConfirm";
import { api, type Project } from "../shared/api";
import { formatDateTime } from "../shared/format";
import { notifyError } from "../shared/notify";
import { barPosition, emptyLightingData, paintRange } from "./editing";
import { EFFECT_LABELS } from "./effects";
import { lighting, useLighting } from "./engine";
import { beatPosition, compileTrack, sameEffect } from "./track";

const CELL_W = 22;
const BAR_H = 18;
const CELL_H = 56;

// paint: 選んだ演出でなぞる / erase: なぞった拍を消灯に戻す / bar: クリックした拍を小節の 1 拍目にする
type Mode = "paint" | "erase" | "bar";

const toHex = (rgb: Rgb) => "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;

function cellBackground(effect: Effect | null): string {
  if (!effect) return "transparent";
  if (effect.name === "rainbow") return `linear-gradient(90deg, red, yellow, lime, cyan, blue, magenta)`;
  if (effect.name === "blackout") return "#333";
  const [r, g, b] = effect.color.map((v) => Math.round(v * effect.brightness));
  return `rgb(${r}, ${g}, ${b})`;
}

const describe = (v: LightingVersion) => `${v.name}（${formatDateTime(v.createdAt)}）`;

export function LightingEditor({ project, audioRef }: { project: Project; audioRef: RefObject<HTMLAudioElement | null> }) {
  const songId = project.id;
  const audioSha256 = project.audio!.sha256;
  const { status } = useLighting();
  const { confirm, element } = useConfirm();

  const [data, setData] = useState<LightingData | null>(null);
  // 取り消せるのは、なぞった操作だけ
  const [past, setPast] = useState<(Effect | null)[][]>([]);
  const [dirty, setDirty] = useState(false);
  const [versions, setVersions] = useState<LightingVersion[]>([]);
  const [selectedVersion, setSelectedVersion] = useState("");
  const [name, setName] = useState("演出");
  const [detecting, setDetecting] = useState(false);
  const [mode, setMode] = useState<Mode>("paint");
  const [brush, setBrush] = useState<Effect>({ name: "chase", speed: 0.25, color: [255, 0, 0], brightness: 1 });
  const [drag, setDrag] = useState<{ anchor: number; base: (Effect | null)[] } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);

  const show = (loaded: LightingData, version?: LightingVersion) => {
    setData(loaded);
    setPast([]);
    setDirty(false);
    if (version) {
      setName(version.name);
      setSelectedVersion(version.id);
    }
  };

  // 最新のバージョンを開く。なければ、拍の検出から始める
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const lightings = (await api.listVersions(songId)).filter((v): v is LightingVersion => v.kind === "lighting");
      if (cancelled) return;
      setVersions(lightings);
      const newest = lightings[lightings.length - 1];
      if (newest) {
        const loaded = await api.getLighting(songId, newest.id);
        if (!cancelled) show(loaded, newest);
      }
    })().catch(notifyError);
    return () => {
      cancelled = true;
    };
  }, [songId]);

  // 器具に出す。音源の再生位置にある演出を、編集の途中でも確かめられる
  const track = useMemo(() => (data ? compileTrack(data) : null), [data]);
  useEffect(() => {
    lighting.setPreview(track ? { track, position: () => audioRef.current?.currentTime ?? 0 } : null);
    return () => lighting.setPreview(null);
  }, [track, audioRef]);

  // 再生位置の線。再生中は、見える範囲に追いかける
  useEffect(() => {
    if (!data) return;
    let id = 0;
    const tick = () => {
      const audio = audioRef.current;
      const playhead = playheadRef.current;
      const scroller = scrollRef.current;
      if (audio && playhead) {
        const position = beatPosition(data.beats, audio.currentTime) ?? (audio.currentTime < data.beats[0] ? 0 : data.beats.length);
        const x = position * CELL_W;
        playhead.style.transform = `translateX(${x}px)`;
        if (scroller && !audio.paused && (x < scroller.scrollLeft || x > scroller.scrollLeft + scroller.clientWidth - 40)) scroller.scrollLeft = x - 80;
      }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [data?.beats, audioRef]);

  const value = mode === "erase" ? null : brush;

  const onCellDown = (i: number) => {
    if (!data) return;
    if (mode === "bar") {
      setData({ ...data, firstBarBeat: i });
      setDirty(true);
      return;
    }
    setDrag({ anchor: i, base: data.steps });
    setData({ ...data, steps: paintRange(data.steps, i, i, value) });
  };
  const onCellEnter = (i: number) => {
    if (drag && data) setData({ ...data, steps: paintRange(drag.base, drag.anchor, i, value) });
  };
  useEffect(() => {
    if (!drag) return;
    const finish = () => {
      setPast((p) => [...p.slice(-49), drag.base]);
      setDirty(true);
      setDrag(null);
    };
    window.addEventListener("mouseup", finish);
    return () => window.removeEventListener("mouseup", finish);
  }, [drag]);

  const undo = () => {
    const previous = past[past.length - 1];
    if (!data || !previous) return;
    setData({ ...data, steps: previous });
    setPast(past.slice(0, -1));
    setDirty(true);
  };

  const seek = (beat: number) => {
    if (data && audioRef.current) audioRef.current.currentTime = data.beats[beat];
  };

  const detect = async () => {
    setDetecting(true);
    try {
      const { beats } = await api.detectBeats(songId);
      if (beats.length === 0) throw new Error("拍を検出できませんでした");
      show(emptyLightingData(audioSha256, beats));
      setDirty(true);
    } catch (e) {
      notifyError(e);
    } finally {
      setDetecting(false);
    }
  };

  const loadVersion = () => {
    const version = versions.find((v) => v.id === selectedVersion);
    if (!version) return;
    const run = () => api.getLighting(songId, version.id).then((loaded) => show(loaded, version)).catch(notifyError);
    if (dirty) confirm("保存していない編集内容は消えます。このバージョンを開きますか？", run);
    else run();
  };

  const save = async () => {
    if (!data) return;
    try {
      const version = await api.saveLighting(songId, name.trim() || "演出", data);
      setVersions((all) => [...all, version]);
      setSelectedVersion(version.id);
      setDirty(false);
      notifications.show({ color: "green", message: `「${version.name}」を新しいバージョンとして保存しました` });
    } catch (e) {
      notifyError(e);
    }
  };

  const bpm = data && data.beats.length > 1 ? (60 * (data.beats.length - 1)) / (data.beats[data.beats.length - 1] - data.beats[0]) : null;

  return (
    <Stack gap="md">
      {element}
      <Group>
        <Button
          size="xs"
          variant="light"
          loading={detecting}
          onClick={() => (data?.steps.some(Boolean) ? confirm("拍を検出し直すと、いまの編集内容は消えます。実行しますか？", detect) : detect())}
        >
          拍を検出
        </Button>
        {bpm && (
          <Text size="xs" c="dimmed">
            {data!.beats.length} 拍、平均 {bpm.toFixed(1)} BPM
          </Text>
        )}
        {versions.length > 0 && (
          <>
            <NativeSelect
              size="xs"
              w={300}
              value={selectedVersion}
              data={[{ value: "", label: "保存したバージョンを開く" }, ...[...versions].reverse().map((v) => ({ value: v.id, label: describe(v) }))]}
              onChange={(e) => setSelectedVersion(e.currentTarget.value)}
            />
            <Button size="xs" variant="default" disabled={!selectedVersion} onClick={loadVersion}>
              開く
            </Button>
          </>
        )}
        <Badge color={status === "open" ? "green" : "gray"} variant="light" ml="auto">
          {status === "open" ? "照明を出力中" : "照明の出力は閉じています"}
        </Badge>
        {status !== "open" && (
          <Button size="xs" variant="light" loading={status === "opening"} onClick={() => lighting.open()}>
            照明の出力を開く
          </Button>
        )}
      </Group>
      {data && data.audioSha256 !== audioSha256 && (
        <Text size="xs" c="yellow">
          このバージョンの拍は、いまの音源とは別の音源で検出したものです。拍がずれているときは、「拍を検出」でやり直してください。
        </Text>
      )}

      {!data ? (
        <Text size="sm" c="dimmed">
          「拍を検出」で、音源から拍を求めます（AI 環境が要ります）。拍が並んだら、演出を選んでなぞります。
        </Text>
      ) : (
        <>
          <Group gap="xs" align="flex-end">
            {EFFECT_NAMES.map((effectName) => (
              <Button
                key={effectName}
                size="xs"
                variant={mode === "paint" && brush.name === effectName ? "filled" : "light"}
                onClick={() => {
                  setMode("paint");
                  setBrush({ ...brush, name: effectName });
                }}
              >
                {EFFECT_LABELS[effectName]}
              </Button>
            ))}
            <Button size="xs" color="gray" variant={mode === "erase" ? "filled" : "light"} onClick={() => setMode("erase")}>
              消す
            </Button>
            <Button size="xs" color="gray" variant={mode === "bar" ? "filled" : "light"} onClick={() => setMode("bar")}>
              小節の頭を指定
            </Button>
            <Button size="xs" variant="default" disabled={past.length === 0} onClick={undo}>
              元に戻す
            </Button>
          </Group>
          <Group gap="lg" align="flex-end">
            <Stack gap={2} w={220}>
              <Text size="xs">速さ（回/拍）: {brush.speed}</Text>
              <Slider min={0.05} max={4} step={0.05} value={brush.speed} onChange={(speed) => setBrush({ ...brush, speed })} />
            </Stack>
            <Stack gap={2} w={220}>
              <Text size="xs">明るさ: {brush.brightness}</Text>
              <Slider min={0} max={1} step={0.01} value={brush.brightness} onChange={(brightness) => setBrush({ ...brush, brightness })} />
            </Stack>
            <ColorInput
              size="xs"
              label="色（レインボーでは使わない）"
              w={200}
              format="hex"
              value={toHex(brush.color)}
              onChange={(hex) => /^#[0-9a-f]{6}$/i.test(hex) && setBrush({ ...brush, color: fromHex(hex) })}
            />
          </Group>

          <div ref={scrollRef} style={{ overflowX: "auto", paddingBottom: 8 }}>
            <div style={{ position: "relative", width: data.beats.length * CELL_W, userSelect: "none" }}>
              <div style={{ display: "flex", height: BAR_H }}>
                {data.beats.map((time, i) => {
                  const pos = barPosition(i, data.firstBarBeat, data.beatsPerBar);
                  return (
                    <div
                      key={i}
                      title={`${time.toFixed(2)} 秒。クリックで再生位置を移す`}
                      onClick={() => seek(i)}
                      style={{
                        width: CELL_W,
                        flex: "none",
                        fontSize: 10,
                        color: "var(--mantine-color-dimmed)",
                        cursor: "pointer",
                        borderLeft: pos?.beat === 0 ? "2px solid var(--mantine-color-gray-6)" : "1px solid var(--mantine-color-dark-4)",
                      }}
                    >
                      {pos?.beat === 0 ? pos.bar : ""}
                    </div>
                  );
                })}
              </div>
              <div style={{ display: "flex", height: CELL_H, cursor: mode === "bar" ? "pointer" : "crosshair" }}>
                {data.steps.map((step, i) => {
                  const pos = barPosition(i, data.firstBarBeat, data.beatsPerBar);
                  const blockStart = step !== null && !sameEffect(step, data.steps[i - 1] ?? null);
                  return (
                    <div
                      key={i}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        onCellDown(i);
                      }}
                      onMouseEnter={() => onCellEnter(i)}
                      title={step ? `${EFFECT_LABELS[step.name]}（速さ ${step.speed}、明るさ ${step.brightness}）` : "消灯"}
                      style={{
                        width: CELL_W,
                        flex: "none",
                        background: cellBackground(step),
                        borderLeft: pos?.beat === 0 ? "2px solid var(--mantine-color-gray-6)" : "1px solid var(--mantine-color-dark-4)",
                        borderBottom: "1px solid var(--mantine-color-dark-4)",
                        borderTop: "1px solid var(--mantine-color-dark-4)",
                        fontSize: 10,
                        color: "#fff",
                        textShadow: "0 0 2px #000",
                        overflow: "visible",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {blockStart ? EFFECT_LABELS[step.name] : ""}
                    </div>
                  );
                })}
              </div>
              <div ref={playheadRef} style={{ position: "absolute", top: 0, bottom: 0, left: 0, width: 2, background: "#f55", pointerEvents: "none" }} />
            </div>
          </div>
          <Text size="xs" c="dimmed">
            演出を選んで拍の上をなぞると、なぞった範囲にその演出が入ります。同じ動作が続く範囲が 1 つのブロックで、演出はブロックの最初の拍から始まります。
            上の数字は小節で、クリックすると再生位置が移ります。音源を再生すると、照明の出力を開いていれば、いまの位置の演出が器具に出ます。
          </Text>

          <Group align="flex-end">
            <TextInput size="xs" w={220} label="バージョンの名前" value={name} onChange={(e) => setName(e.currentTarget.value)} />
            <Button size="xs" disabled={!dirty} onClick={save}>
              新しいバージョンとして保存
            </Button>
            {dirty && (
              <Text size="xs" c="yellow">
                保存していない編集があります
              </Text>
            )}
          </Group>
        </>
      )}
    </Stack>
  );
}
