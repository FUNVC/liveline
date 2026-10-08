export function formatTime(ms: number): string {
  const sign = ms < 0 ? "-" : "";
  const total = Math.abs(ms) / 1000;
  const m = Math.floor(total / 60);
  return `${sign}${m}:${(total - m * 60).toFixed(2).padStart(5, "0")}`;
}

export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const formatGB = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(2)} GB`;

export const formatDateTime = (iso: string) => new Date(iso).toLocaleString("ja-JP", { dateStyle: "short", timeStyle: "short" });
