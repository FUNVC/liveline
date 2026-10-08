import { useRef, useState } from "react";
import type { Project } from "../shared/api";
import { editPhrase } from "./lyricsText";

type Snapshot = Pick<Project, "lyrics" | "timings" | "taps">;

// テキストボックスでの歌詞の編集と、その取り消し。取り消しは編集の直前の状態に戻すので、
// 編集以外の更新（分割・結合・オフセットなど）が入ったら履歴を捨てる。戻すと、その更新まで消えてしまうため
export function useLyricsEdit(project: Project, update: (patch: Partial<Project>) => void) {
  const [history, setHistory] = useState<Snapshot[]>([]);
  // 同じ行を続けて直している間は、1 回の編集として履歴にまとめる（1 文字ずつ戻さずに済む）
  const editing = useRef<number | null>(null);

  const edit = (pi: number, input: string) => {
    const { lyrics, timings, taps } = project;
    if (!lyrics) return;
    const next = editPhrase(lyrics, timings, taps ?? {}, pi, input);
    if (!next) return;
    if (editing.current !== pi) setHistory((h) => [...h, { lyrics, timings, taps }]);
    // 行が消えると、同じ番号は別の行を指す
    editing.current = next.lyrics.phrases.length < lyrics.phrases.length ? null : pi;
    update(next);
  };

  const undo = () => {
    const last = history.at(-1);
    if (!last) return;
    setHistory(history.slice(0, -1));
    editing.current = null;
    update(last);
  };

  const otherUpdate = (patch: Partial<Project>) => {
    setHistory([]);
    editing.current = null;
    update(patch);
  };

  return { edit, undo, canUndo: history.length > 0, update: otherUpdate };
}
