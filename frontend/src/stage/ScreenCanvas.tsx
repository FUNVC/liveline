import { useEffect, useRef } from "react";
import { SCREEN_HEIGHT, SCREEN_WIDTH } from "./draw";

// 出力画面と同じ 1920×1080 の座標で描く canvas。draw は毎フレーム呼ばれる
export function ScreenCanvas({ draw }: { draw: (ctx: CanvasRenderingContext2D) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawRef = useRef(draw);
  drawRef.current = draw;

  useEffect(() => {
    const ctx = ref.current!.getContext("2d")!;
    let id = 0;
    const tick = () => {
      drawRef.current(ctx);
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, []);

  return <canvas ref={ref} width={SCREEN_WIDTH} height={SCREEN_HEIGHT} style={{ width: "100%", display: "block", background: "#000" }} />;
}
