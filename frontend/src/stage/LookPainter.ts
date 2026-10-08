// 操作画面のプレビューに、出力ウィンドウと同じ見せ方（曲間のフェード・クロスフェード・開始前と終了後の画像・同期確認の点滅）を重ねる。
// 何を見せるかは lookAt が決める。ここは canvas 1 枚に描くだけ

import type { Look } from "../playback/transition";
import { SCREEN_HEIGHT, SCREEN_WIDTH } from "./draw";

export class LookPainter {
  // 画面ごとの、直前に描いた曲の番号と、曲が変わった瞬間の前曲の最終フレーム
  private holds = new Map<string, { index: number; canvas: HTMLCanvasElement }>();
  private images = new Map<string, HTMLImageElement>();

  /** screen は画面の名前（前曲のフレームを画面ごとに控えるため）。drawSong は、曲の映像と照明を描く */
  paint(ctx: CanvasRenderingContext2D, screen: string, look: Look, drawSong: () => void) {
    if (look.kind === "flash") {
      fill(ctx, look.on ? "#fff" : "#000", 1);
      return;
    }
    if (look.kind === "image") {
      fill(ctx, "#000", 1);
      const image = look.url ? this.image(look.url) : null;
      if (image && image.naturalWidth > 0 && look.opacity > 0) drawContain(ctx, image, look.opacity);
      return;
    }
    const hold = this.hold(screen);
    // 曲が変わった瞬間は、canvas にまだ前曲の最後のフレームが残っている
    if (hold.index !== look.index) {
      hold.canvas.getContext("2d")!.drawImage(ctx.canvas, 0, 0);
      hold.index = look.index;
    }
    drawSong();
    if (look.crossfade > 0) {
      ctx.globalAlpha = look.crossfade;
      ctx.drawImage(hold.canvas, 0, 0);
      ctx.globalAlpha = 1;
    }
    if (look.opacity < 1) fill(ctx, "#000", 1 - look.opacity);
  }

  private hold(screen: string) {
    let hold = this.holds.get(screen);
    if (!hold) {
      const canvas = document.createElement("canvas");
      canvas.width = SCREEN_WIDTH;
      canvas.height = SCREEN_HEIGHT;
      hold = { index: -1, canvas };
      this.holds.set(screen, hold);
    }
    return hold;
  }

  private image(url: string) {
    let image = this.images.get(url);
    if (!image) {
      image = new Image();
      image.src = url;
      this.images.set(url, image);
    }
    return image;
  }
}

function fill(ctx: CanvasRenderingContext2D, color: string, alpha: number) {
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
  ctx.globalAlpha = 1;
}

// 出力ウィンドウの <img>（object-fit: contain）と同じく、縦横比を保って画面の中央に収める
function drawContain(ctx: CanvasRenderingContext2D, image: HTMLImageElement, alpha: number) {
  const scale = Math.min(SCREEN_WIDTH / image.naturalWidth, SCREEN_HEIGHT / image.naturalHeight);
  const w = image.naturalWidth * scale;
  const h = image.naturalHeight * scale;
  ctx.globalAlpha = alpha;
  ctx.drawImage(image, (SCREEN_WIDTH - w) / 2, (SCREEN_HEIGHT - h) / 2, w, h);
  ctx.globalAlpha = 1;
}
