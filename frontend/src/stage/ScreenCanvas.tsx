import { useRef } from "react";
import { useAnimationFrame } from "../shared/useAnimationFrame";
import { SCREEN_HEIGHT, SCREEN_WIDTH } from "./draw";

// 出力画面と同じ 1920×1080 の座標で描く canvas。draw は毎フレーム呼ばれる
export function ScreenCanvas({ draw }: { draw: (ctx: CanvasRenderingContext2D) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useAnimationFrame(() => draw(ref.current!.getContext("2d")!));

  return <canvas ref={ref} width={SCREEN_WIDTH} height={SCREEN_HEIGHT} style={{ width: "100%", display: "block", background: "#000" }} />;
}
