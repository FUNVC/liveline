// 画面の URL。ライブ・楽曲と、その中で開いているタブを URL に持つので、リロードしても同じ画面に戻る。
// 曲はライブの中にあるので、曲の URL もライブの下に置く

export const LIVE_TABS = ["setlist", "versions", "lighting", "settings", "playback"] as const;
export type LiveTab = (typeof LIVE_TABS)[number];

export const livePath = (liveId: string, tab: LiveTab = "setlist") => `/lives/${liveId}/${tab}`;

export const songPath = (liveId: string, songId: string, tab: string = "lyrics") => `/lives/${liveId}/songs/${songId}/${tab}`;
