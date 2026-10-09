// Undo / Redo。メモリ上だけで持ち、ディスクには残さない
// group は直前に積んだ変更のまとまり。同じまとまりの変更が続く間は、1 回の変更として扱う
export type History<T> = { past: T[]; future: T[]; group?: string };

const LIMIT = 200;

export const emptyHistory = <T>(): History<T> => ({ past: [], future: [] });

// 変更の直前の状態を積む。新しい変更が入ったら Redo はできなくなる。
// group が直前の変更と同じなら積まない（同じ行を 1 文字ずつ直すときに、1 文字ずつ戻さずに済むように）
export function record<T>(h: History<T>, before: T, group?: string): History<T> {
  if (group !== undefined && h.group === group) return h;
  return { past: [...h.past, before].slice(-LIMIT), future: [], group };
}

export function undo<T>(h: History<T>, current: T): { history: History<T>; value: T } | null {
  const value = h.past[h.past.length - 1];
  if (value === undefined) return null;
  return { history: { past: h.past.slice(0, -1), future: [current, ...h.future] }, value };
}

export function redo<T>(h: History<T>, current: T): { history: History<T>; value: T } | null {
  const [value, ...future] = h.future;
  if (value === undefined) return null;
  return { history: { past: [...h.past, current], future }, value };
}
