import { createContext, useContext } from "react";

// 開いている曲が属するライブの id。曲の API はライブの下にあるので、曲の画面の部品はここから取る
export const SongLiveContext = createContext("");

export const useSongLiveId = () => useContext(SongLiveContext);
