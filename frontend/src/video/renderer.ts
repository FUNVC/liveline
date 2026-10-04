// PixiJS による歌詞映像の描画。render(tMs) は時刻だけで絵が決まるようにしてあり、
// プレビューでも書き出しでも同じ関数でフレームを作る。
import { Application, CanvasTextMetrics, Container, FillGradient, Graphics, Text, TextStyle } from "pixi.js";
import "@fontsource/noto-sans-jp/700.css";
import "@fontsource/shippori-mincho/700.css";
import "@fontsource/zen-maru-gothic/700.css";
import { FONTS, PRESETS, videoSize, type Gradient, type Preset, type VideoSettings } from "../shared/presets";
import { breakLines, chorusIntensity, phraseLife, wipeX, type Line, type Scene, type ScenePhrase } from "./scene";

// 画面の幅に対する、歌詞の最大幅
const MAX_WIDTH_RATIO = 0.86;
// 登場・退場で動く距離（画面の高さに対する割合）
const SLIDE_RATIO = 0.04;
// pop で文字が現れるときの拡大が収まるまでの時間
const POP_MS = 220;
const CHORUS_RAMP_MS = 400;

const easeOut = (p: number) => 1 - (1 - p) ** 3;

function gradient(g: Gradient, w: number, h: number): Graphics {
  const fill = new FillGradient({
    type: "linear",
    start: { x: 0, y: 0 },
    end: { x: 0, y: 1 },
    colorStops: [
      { offset: 0, color: g.top },
      { offset: 1, color: g.bottom },
    ],
  });
  return new Graphics().rect(0, 0, w, h).fill(fill);
}

// 1 フレーズ分の表示物。文字は 1 文字ずつ別の Text にして、歌った分だけ色を変える・文字ごとに現れる、を可能にする
class PhraseView {
  readonly container = new Container();
  private readonly lines: { line: Line; y: number; mask: Graphics | null }[] = [];
  private readonly popChars: Text[] = [];
  private readonly widths: number[];
  private readonly lineHeight: number;
  readonly scale: number;

  constructor(
    private readonly phrase: ScenePhrase,
    private readonly preset: Preset,
    fontSize: number,
    maxWidth: number,
    family: string,
  ) {
    this.scale = phrase.chorus ? preset.chorusScale : 1;
    const style = (fill: string) =>
      new TextStyle({
        fontFamily: family,
        fontSize,
        fontWeight: "700",
        fill,
        stroke: preset.outline ? { color: preset.outline, width: fontSize * 0.14, join: "round" } : undefined,
      });
    const base = style(preset.text);
    this.widths = phrase.chars.map((ch) => {
      const w = CanvasTextMetrics.measureText(ch, base).width;
      return w > 0 ? w : fontSize * 0.3;
    });
    this.lineHeight = fontSize * 1.35;
    const lines = breakLines(this.widths, phrase.wordEnds, maxWidth / this.scale);
    const accent = phrase.chorus ? preset.chorusHighlight : preset.highlight;

    lines.forEach((line, li) => {
      const y = (li - (lines.length - 1) / 2) * this.lineHeight;
      const baseLayer = new Container();
      const highlightLayer = new Container();
      let x = -line.width / 2;
      for (let i = line.from; i < line.to; i++) {
        const w = this.widths[i];
        const ch = phrase.chars[i];
        if (preset.mode === "pop") {
          const t = new Text({ text: ch, style: style(accent) });
          t.anchor.set(0.5, 0.5);
          t.position.set(x + w / 2, y);
          baseLayer.addChild(t);
          this.popChars[i] = t;
        } else {
          const t = new Text({ text: ch, style: style(preset.mode === "static" && phrase.chorus ? accent : preset.text) });
          t.anchor.set(0, 0.5);
          t.position.set(x, y);
          baseLayer.addChild(t);
          if (preset.mode === "wipe") {
            const h = new Text({ text: ch, style: style(accent) });
            h.anchor.set(0, 0.5);
            h.position.set(x, y);
            highlightLayer.addChild(h);
          }
        }
        x += w;
      }
      this.container.addChild(baseLayer);
      let mask: Graphics | null = null;
      if (preset.mode === "wipe") {
        mask = new Graphics();
        highlightLayer.mask = mask;
        this.container.addChild(highlightLayer, mask);
      }
      this.lines.push({ line, y, mask });
    });
  }

  update(tMs: number): void {
    const { phrase, preset } = this;
    if (preset.mode === "wipe") {
      for (const { line, y, mask } of this.lines) {
        const x = wipeX(line, this.widths, phrase.times, tMs);
        mask!.clear().rect(-line.width / 2, y - this.lineHeight / 2, x, this.lineHeight).fill(0xffffff);
      }
    } else if (preset.mode === "pop") {
      phrase.chars.forEach((_, i) => {
        const [start] = phrase.times[i];
        const p = Math.min(Math.max((tMs - start) / POP_MS, 0), 1);
        const text = this.popChars[i];
        text.alpha = tMs >= start ? 1 : 0;
        text.scale.set(1 + 0.45 * (1 - easeOut(p)));
      });
    }
  }
}

export class LyricRenderer {
  private readonly views = new Map<number, PhraseView>();
  private readonly phraseLayer = new Container();
  private readonly chorusBackground: Graphics;

  private constructor(
    readonly app: Application,
    private readonly scene: Scene,
    private readonly preset: Preset,
    private readonly family: string,
    private readonly width: number,
    private readonly height: number,
  ) {
    app.stage.addChild(gradient(preset.background, width, height));
    this.chorusBackground = gradient(preset.chorusBackground, width, height);
    this.chorusBackground.alpha = 0;
    app.stage.addChild(this.chorusBackground, this.phraseLayer);
  }

  get canvas(): HTMLCanvasElement {
    return this.app.canvas;
  }

  static async create(scene: Scene, settings: VideoSettings): Promise<LyricRenderer> {
    const preset: Preset = PRESETS[settings.preset];
    const family = FONTS[settings.font ?? preset.font].family;
    const { width, height } = videoSize(settings.aspect, settings.resolution);
    // 画面に出る文字の分だけフォントを読み込んでから、文字幅を測る
    const text = [...new Set(scene.phrases.flatMap((p) => p.chars))].join("");
    await document.fonts.load(`700 40px "${family}"`, text);
    const app = new Application();
    await app.init({ width, height, antialias: true, autoStart: false, resolution: 1, autoDensity: false });
    return new LyricRenderer(app, scene, preset, family, width, height);
  }

  render(tMs: number): void {
    const { preset, scene } = this;
    this.chorusBackground.alpha = chorusIntensity(tMs, scene.chorus, CHORUS_RAMP_MS);
    const fontSize = Math.min(this.width, this.height) * preset.fontScale;
    const visible = new Set<number>();
    scene.phrases.forEach((phrase, i) => {
      const life = phraseLife(tMs, phrase.startMs, phrase.endMs, preset.leadMs, preset.holdMs);
      if (!life.visible) return;
      visible.add(i);
      let view = this.views.get(i);
      if (!view) {
        view = new PhraseView(phrase, preset, fontSize, this.width * MAX_WIDTH_RATIO, this.family);
        this.views.set(i, view);
        this.phraseLayer.addChild(view.container);
      }
      view.update(tMs);
      const enter = easeOut(life.inProgress);
      const exit = easeOut(life.outProgress);
      const slide = this.height * SLIDE_RATIO;
      let offsetY = 0;
      let scale = 1;
      if (preset.motion === "slide") offsetY = (1 - enter) * slide - exit * slide;
      else if (preset.motion === "zoom") scale = (0.85 + 0.15 * enter) * (1 + 0.1 * exit);
      view.container.alpha = enter * (1 - exit);
      view.container.scale.set(view.scale * scale);
      view.container.position.set(this.width / 2, this.height * preset.y + offsetY);
    });
    for (const [i, view] of this.views) {
      if (visible.has(i)) continue;
      view.container.destroy({ children: true });
      this.views.delete(i);
    }
    this.app.render();
  }

  destroy(): void {
    this.app.destroy(true, { children: true });
  }
}
