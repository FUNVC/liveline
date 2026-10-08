import { useEffect, useRef } from "react";

/**
 * 表示している間、毎フレーム callback を呼ぶ。callback は最新のものを使う。
 * 次のフレームを先に登録してから呼ぶので、callback が 1 回例外を投げてもループは止まらない
 */
export function useAnimationFrame(callback: () => void) {
  const ref = useRef(callback);
  ref.current = callback;

  useEffect(() => {
    let id = 0;
    const tick = () => {
      id = requestAnimationFrame(tick);
      ref.current();
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, []);
}
