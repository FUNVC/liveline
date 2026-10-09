export function formatTime(ms: number): string {
  const sign = ms < 0 ? "-" : "";
  const total = Math.abs(ms) / 1000;
  const m = Math.floor(total / 60);
  return `${sign}${m}:${(total - m * 60).toFixed(2).padStart(5, "0")}`;
}

// 一覧の 1 件。読めない曲・ライブは、名前の代わりに読めない理由を出す
export const summaryLabel = (s: { id: string; name: string } | { id: string; error: string }) =>
  "error" in s ? `（読み込めません: ${s.error}）` : s.name;

export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const formatGB = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(2)} GB`;

export const formatDateTime = (iso: string) => new Date(iso).toLocaleString("ja-JP", { dateStyle: "short", timeStyle: "short" });
