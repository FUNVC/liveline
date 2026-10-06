// 曲の照明の編集中の状態。タイムラインの照明の行と、照明タブが共有する。
// 作業中の内容は、編集のたびに曲のプロジェクトへ自動で保存する。バージョンは、その内容の控えとして登録する。
// 編集（なぞる）ができるのは照明タブだけだが、行の表示と器具へのプレビューは、どのタブでも出す。

import { notifications } from "@mantine/notifications";
import type { Effect, LightingData, LightingVersion } from "@textalive/shared";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { api, type Project } from "../shared/api";
import { notifyError } from "../shared/notify";
import { emptyHistory, record, redo as redoHistory, undo as undoHistory, type History } from "../timing/history";
import { emptyLightingData, lightingBlocks, nearestBarHead, shiftBeats } from "./editing";
import { lighting } from "./engine";
import { compileTrack } from "./track";

// paint: 選んだ演出でなぞる / erase: なぞった拍を消灯に戻す / bar: クリックした拍を小節の 1 拍目にする
export type Mode = "paint" | "erase" | "bar";

export type Tool = { mode: Mode; brush: Effect };

const DEFAULT_TOOL: Tool = { mode: "paint", brush: { pattern: "chase", direction: "right", palette: "single", speed: 0.5, color: [255, 0, 0], brightness: 1 } };

// 編集が止まってからこの時間がたったら保存する。なぞっている間は保存しない
const AUTOSAVE_MS = 400;

type Steps = (Effect | null)[];

export function useLightingDraft(liveId: string, project: Project, audioRef: RefObject<HTMLAudioElement | null>, persist: (data: LightingData) => void) {
  const songId = project.id;
  const audioSha256 = project.audio!.sha256;

  const [data, setData] = useState<LightingData | null>(project.lighting ?? null);
  // 取り消し・やり直しできるのは、演出（steps）の編集だけ。拍の検出・バージョンを開く・拍の起点を動かすと消える
  const [history, setHistory] = useState<History<Steps>>(emptyHistory);
  const [versions, setVersions] = useState<LightingVersion[]>([]);
  const [selectedVersion, setSelectedVersion] = useState("");
  const [name, setName] = useState("演出");
  const [detecting, setDetecting] = useState(false);
  // 拍の検出に渡す BPM。空なら、音源からテンポも求める
  const [bpm, setBpm] = useState<number | null>(project.lighting?.bpm ?? null);
  const [tool, setTool] = useState<Tool>(DEFAULT_TOOL);
  // 選んでいるブロックの中の拍。ブロックの範囲は steps から求める（編集で範囲が変わっても追従する）
  const [selected, select] = useState<number | null>(null);
  // スライダーを動かしている間の、動かし始める前の steps。動かし終えたときに 1 回の操作として取り消しの履歴に入れる
  const editBase = useRef<Steps | null>(null);

  // 最後に保存した（または読み込んだ）内容。これと違うものだけを保存する
  const saved = useRef(data);
  const latest = useRef(data);
  latest.current = data;
  const persistRef = useRef(persist);
  persistRef.current = persist;

  useEffect(() => {
    if (!data || data === saved.current) return;
    const timer = setTimeout(() => {
      saved.current = data;
      persistRef.current(data);
    }, AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [data]);

  // 画面を離れるときは、待たずに保存する
  useEffect(
    () => () => {
      if (latest.current && latest.current !== saved.current) persistRef.current(latest.current);
    },
    [],
  );

  const show = (loaded: LightingData, version?: LightingVersion) => {
    setData(loaded);
    setBpm(loaded.bpm);
    setHistory(emptyHistory());
    if (version) {
      setName(version.name);
      setSelectedVersion(version.id);
    }
  };

  // 保存したバージョンの一覧
  useEffect(() => {
    let cancelled = false;
    api
      .listVersions(liveId, songId)
      .then((all) => !cancelled && setVersions(all.filter((v): v is LightingVersion => v.kind === "lighting")))
      .catch(notifyError);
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
  const commitPaint = useCallback((base: Steps) => setHistory((h) => record(h, base)), []);

  const selectedBlock = useMemo(
    () => (data && selected !== null ? lightingBlocks(data.steps).find((b) => b.from <= selected && selected <= b.to) ?? null : null),
    [data, selected],
  );

  /** 選んでいるブロックの動作を、patch の分だけ変える。続けて呼べる（スライダー用）ので、確定は endEdit で行う */
  const editBlock = (patch: Partial<Effect>) => {
    if (!data || !selectedBlock) return;
    editBase.current ??= data.steps;
    const { from, to, effect } = selectedBlock;
    const next = { ...effect, ...patch };
    setData((d) => d && { ...d, steps: d.steps.map((step, i) => (i >= from && i <= to ? next : step)) });
  };

  const endEdit = () => {
    if (editBase.current) commitPaint(editBase.current);
    editBase.current = null;
  };

  const setFirstBarBeat = useCallback((firstBarBeat: number) => setData((d) => d && { ...d, firstBarBeat }), []);

  const step = (move: typeof undoHistory) => {
    const result = data && move(history, data.steps);
    if (!result) return;
    setData((d) => d && { ...d, steps: result.value });
    setHistory(result.history);
  };
  const undo = () => step(undoHistory);
  const redo = () => step(redoHistory);

  /** 拍の起点を動かす。すべての拍が deltaSec だけ動く（プラスで後ろへ）。捨てた拍があると番号が詰まるので、取り消しの履歴は消す */
  const shift = (deltaSec: number) => {
    setData((d) => d && shiftBeats(d, deltaSec));
    setHistory(emptyHistory());
  };

  /** いまの再生位置にいちばん近い小節の頭（黄色い線）を、再生位置に合わせる。止めた位置が実際の小節の頭のときに使う */
  const alignBarToPlayhead = () => {
    const audio = audioRef.current;
    if (!data || !audio) return;
    const now = audio.currentTime;
    const head = nearestBarHead(data.beats, data.firstBarBeat, data.beatsPerBar, now);
    if (head !== null) shift(now - data.beats[head]);
  };

  /** 拍を検出し直す。いまの編集内容は消える。検出したテンポは、BPM の入力に入れる */
  const detect = async () => {
    setDetecting(true);
    try {
      const found = await api.detectBeats(liveId, songId, bpm);
      if (found.beats.length === 0) throw new Error("拍を検出できませんでした");
      show(emptyLightingData(audioSha256, found.beats, found.bpm));
    } catch (e) {
      notifyError(e);
    } finally {
      setDetecting(false);
    }
  };

  /** 保存したバージョンを作業中の内容として開く。いまの編集内容は消える */
  const loadVersion = async (id: string) => {
    const version = versions.find((v) => v.id === id);
    if (!version) return;
    try {
      show(await api.getLighting(liveId, songId, version.id), version);
    } catch (e) {
      notifyError(e);
    }
  };

  /** 作業中の内容を、新しいバージョンとして登録する。ライブで選べるのは登録したバージョン */
  const register = async () => {
    if (!data) return;
    try {
      const version = await api.saveLighting(liveId, songId, name.trim() || "演出", data);
      setVersions((all) => [...all, version]);
      setSelectedVersion(version.id);
      notifications.show({ color: "green", message: `「${version.name}」をバージョンとして登録しました` });
    } catch (e) {
      notifyError(e);
    }
  };

  return {
    data,
    track,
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
    selectedBlock,
    select,
    editBlock,
    endEdit,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    audioSha256,
    paint,
    commitPaint,
    setFirstBarBeat,
    undo,
    redo,
    shift,
    alignBarToPlayhead,
    detect,
    loadVersion,
    register,
  };
}

export type LightingDraft = ReturnType<typeof useLightingDraft>;
