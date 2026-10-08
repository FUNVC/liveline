import { useEffect, useState } from "react";
import { engine, useEngine } from "./engine";
import { songIndexAt } from "./timeline";
import { useConfirm } from "./useConfirm";

// 再生位置の表示を更新する。再生中は基準時計から決まる位置が刻々と進む
export function usePosition(): number {
  const [pos, setPos] = useState(() => engine.position());
  useEffect(() => {
    const timer = setInterval(() => setPos(engine.position()), 100);
    return () => clearInterval(timer);
  }, []);
  return pos;
}

// 再生の操作。再生位置の表示と、曲ごとの開始ボタンで共通に使う
export function usePlaybackActions(pos: number) {
  const { plan, session, checking } = useEngine();
  const { confirm, element } = useConfirm();

  const { status } = session;
  const current = status === "standby" ? null : plan.songs[songIndexAt(plan.songs, pos)];
  const currentIndex = current ? plan.songs.indexOf(current) : -1;
  // 再生中に再生を止める・位置を変える操作は、実行前に確認する（確認の間も再生は続く）
  const guard = (message: string, run: () => void) => (status === "playing" ? confirm(message, run) : run());

  const startSong = (itemId: string) => {
    const index = plan.songs.findIndex((s) => s.itemId === itemId);
    const song = plan.songs[index];
    const message = index === currentIndex ? `「${song.name}」を先頭からやり直します。` : `別の曲へ移動して、「${song.name}」から通しで再生します。`;
    guard(message, () => void engine.start("live", song.itemId));
  };

  return { status, checking, current, currentIndex, confirm, guard, startSong, element };
}
