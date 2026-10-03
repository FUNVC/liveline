// Undo / Redo。メモリ上だけで持ち、ディスクには残さない
export type History<T> = { past: T[]; future: T[] };

const LIMIT = 200;

export const emptyHistory = <T>(): History<T> => ({ past: [], future: [] });

// 変更の直前の状態を積む。新しい変更が入ったら Redo はできなくなる
export function record<T>(h: History<T>, before: T): History<T> {
  return { past: [...h.past, before].slice(-LIMIT), future: [] };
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
