// 画面の URL。ライブ・楽曲と、その中で開いているタブを URL に持つので、リロードしても同じ画面に戻る

export const LIVE_TABS = ["setlist", "versions", "playback"] as const;
export type LiveTab = (typeof LIVE_TABS)[number];

export const livePath = (liveId: string, tab: LiveTab = "setlist") => `/lives/${liveId}/${tab}`;

export const SETTINGS_PATH = "/settings";

export const songPath = (songId: string, tab: string = "lyrics") => `/songs/${songId}/${tab}`;
