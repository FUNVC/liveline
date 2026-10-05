// 曲の照明の編集中の状態。タイムラインの照明の行と、照明タブが共有する。
// 編集（なぞる）ができるのは照明タブだけだが、行の表示と器具へのプレビューは、どのタブでも出す。

import { notifications } from "@mantine/notifications";
import type { Effect, LightingData, LightingVersion } from "@textalive/shared";
import { useCallback, useEffect, useMemo, useState, type RefObject } from "react";
import { api, type Project } from "../shared/api";
import { notifyError } from "../shared/notify";
import { emptyLightingData, nearestBeat, shiftBeats } from "./editing";
import { lighting } from "./engine";
import { compileTrack } from "./track";

// paint: 選んだ演出でなぞる / erase: なぞった拍を消灯に戻す / bar: クリックした拍を小節の 1 拍目にする
export type Mode = "paint" | "erase" | "bar";

export type Tool = { mode: Mode; brush: Effect };

const DEFAULT_TOOL: Tool = { mode: "paint", brush: { name: "chase", speed: 0.25, color: [255, 0, 0], brightness: 1 } };

type Steps = (Effect | null)[];

export function useLightingDraft(project: Project, audioRef: RefObject<HTMLAudioElement | null>) {
  const songId = project.id;
  const audioSha256 = project.audio!.sha256;

  const [data, setData] = useState<LightingData | null>(null);
  // 取り消せるのは、なぞった操作だけ
  const [past, setPast] = useState<Steps[]>([]);
  const [dirty, setDirty] = useState(false);
  const [versions, setVersions] = useState<LightingVersion[]>([]);
  const [selectedVersion, setSelectedVersion] = useState("");
  const [name, setName] = useState("演出");
  const [detecting, setDetecting] = useState(false);
  // 拍の検出に渡す BPM。空なら、音源からテンポも求める
  const [bpm, setBpm] = useState<number | null>(null);
  const [tool, setTool] = useState<Tool>(DEFAULT_TOOL);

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

  /** なぞっている途中の見た目。取り消しの履歴には入れず、なぞり終えたときに commitPaint で確定する */
  const paint = useCallback((steps: Steps) => setData((d) => d && { ...d, steps }), []);

  /** base は、なぞり始める前の steps */
  const commitPaint = useCallback((base: Steps) => {
    setPast((p) => [...p.slice(-49), base]);
    setDirty(true);
  }, []);

  const setFirstBarBeat = useCallback((firstBarBeat: number) => {
    setData((d) => d && { ...d, firstBarBeat });
    setDirty(true);
  }, []);

  const undo = () => {
    const previous = past[past.length - 1];
    if (!previous) return;
    setData((d) => d && { ...d, steps: previous });
    setPast(past.slice(0, -1));
    setDirty(true);
  };

  /** 拍の起点を動かす。すべての拍が deltaSec だけ動く（プラスで後ろへ）。捨てた拍があると番号が詰まるので、取り消しの履歴は消す */
  const shift = (deltaSec: number) => {
    setData((d) => d && shiftBeats(d, deltaSec));
    setPast([]);
    setDirty(true);
  };

  /** いまの再生位置にいちばん近い拍を、再生位置に合わせる。止めた位置が実際の拍の位置のときに使う */
  const alignToPlayhead = () => {
    const audio = audioRef.current;
    if (!data || !audio || data.beats.length === 0) return;
    const now = audio.currentTime;
    shift(now - data.beats[nearestBeat(data.beats, now)]);
  };

  /** 拍を検出し直す。いまの編集内容は消える。検出したテンポは、BPM の入力に入れる */
  const detect = async () => {
    setDetecting(true);
    try {
      const found = await api.detectBeats(songId, bpm);
      const { beats } = found;
      if (beats.length === 0) throw new Error("拍を検出できませんでした");
      if (found.bpm !== null) setBpm(found.bpm);
      show(emptyLightingData(audioSha256, beats));
      setDirty(true);
    } catch (e) {
      notifyError(e);
    } finally {
      setDetecting(false);
    }
  };

  /** 保存したバージョンを開く。いまの編集内容は消える */
  const loadVersion = async (id: string) => {
    const version = versions.find((v) => v.id === id);
    if (!version) return;
    try {
      show(await api.getLighting(songId, version.id), version);
    } catch (e) {
      notifyError(e);
    }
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

  return {
    data,
    dirty,
    versions,
    selectedVersion,
    setSelectedVersion,
    name,
    setName,
    detecting,
    bpm,
    setBpm,
    tool,
    setTool,
    canUndo: past.length > 0,
    audioSha256,
    paint,
    commitPaint,
    setFirstBarBeat,
    undo,
    shift,
    alignToPlayhead,
    detect,
    loadVersion,
    save,
  };
}

export type LightingDraft = ReturnType<typeof useLightingDraft>;
