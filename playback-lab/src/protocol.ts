import type { Anchor } from "./clock";

export const CHANNEL_NAME = "playback-lab";

export type Role = "lyricA" | "lyricB" | "motion";
export const ROLES: Role[] = ["lyricA", "lyricB", "motion"];

export type Transport =
  | { type: "transport"; playing: true; anchor: Anchor }
  | { type: "transport"; playing: false; songPosSec: number };

export type StatsReport = {
  type: "stats";
  role: Role;
  frameDurMs: number;
  count: number;
  maxAbsMs: number;
  p95AbsMs: number;
  overFrameCount: number;
  seekCount: number;
  droppedFrames: number;
  totalFrames: number;
  rate: number;
};

export type Reset = { type: "reset" };

export type Message = Transport | StatsReport | Reset;

// 別ウィンドウは performance.now() の原点が違うので、時刻は epoch ms で受け渡す
export const nowEpochMs = () => performance.timeOrigin + performance.now();
