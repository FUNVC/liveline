// PixiJS による歌詞映像の描画。render(tMs) は時刻だけで絵が決まるようにしてあり、
// プレビューでも書き出しでも同じ関数でフレームを作る。
import {
  Application,
  CanvasTextMetrics,
  Color,
  Container,
  FillGradient,
  Graphics,
  Text,
  TextStyle,
  type ColorSource,
  type FillInput,
  type TextStyleFontWeight,
} from "pixi.js";
import "@fontsource/noto-sans-jp/700.css";
import "@fontsource/shippori-mincho/700.css";
import "@fontsource/zen-maru-gothic/700.css";
import "@fontsource/klee-one/600.css";
import { FONTS, PRESETS, videoSize, type Gradient, type Preset, type VideoSettings } from "../shared/presets";
import { drawBackdrop } from "./backdrop";
import { easeOut, enterPose, exitPose, inkAlpha, sparks, WRITE_LEAD_MS } from "./motion";
import { breakLines, chorusIntensity, phraseLife, wipeX, type Line, type Scene, type ScenePhrase } from "./scene";

// 画面の幅に対する、歌詞の最大幅
const MAX_WIDTH_RATIO = 0.86;
// 登場・退場で動く距離（画面の高さに対する割合）
const SLIDE_RATIO = 0.04;
const CHORUS_RAMP_MS = 400;
// 1 フレーズの文字の seed の幅。フレーズの文字数はこれより少ない
const SEED_STRIDE = 10000;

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

function mixColor(a: string, b: string, t: number): Color {
  const [ar, ag, ab] = new Color(a).toArray();
  const [br, bg, bb] = new Color(b).toArray();
  return new Color([ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t]);
}

const rainbowAt = (i: number, tMs: number): ColorSource => ({ h: (i * 24 + tMs * 0.06) % 360, s: 90, l: 65 });

// 1 文字分の表示物。wipe・write は 2 枚の Text を重ねるので、動きは texts の全部に同じだけ付ける。
// x・y は動く前の本来の位置
type Glyph = { x: number; y: number; texts: Text[]; accent: Text | null };

// 1 フレーズ分の表示物。文字は 1 文字ずつ別の Text にして、歌った分だけ色を変える・文字ごとに動かす、を可能にする
class PhraseView {
  readonly container = new Container();
  // 塗り分け（wipe）・ペン先（write）のマスクを、行ごとに持つ
  private readonly masks: { line: Line; y: number; mask: Graphics }[] = [];
  private readonly glyphs: Glyph[] = [];
  // 粒とペン先を描く
  private readonly fx: Graphics | null;
  private readonly widths: number[];
  private readonly lineHeight: number;
  private readonly accent: string;
  readonly scale: number;

  constructor(
    private readonly phrase: ScenePhrase,
    private readonly preset: Preset,
    private readonly fontSize: number,
    maxWidth: number,
    family: string,
    weight: string,
    private readonly seed: number,
  ) {
    this.scale = phrase.chorus ? preset.chorusScale : 1;
    const style = (fill: FillInput, stroke = preset.outline ? { color: preset.outline, width: fontSize * 0.14 } : null) =>
      new TextStyle({
        fontFamily: family,
        fontSize,
        fontWeight: weight as TextStyleFontWeight,
        fill,
        stroke: stroke ? { ...stroke, join: "round" } : undefined,
      });
    const base = style(preset.text);
    this.widths = phrase.chars.map((ch) => {
      const w = CanvasTextMetrics.measureText(ch, base).width;
      return w > 0 ? w : fontSize * 0.3;
    });
    this.lineHeight = fontSize * 1.35;
    const lines = breakLines(this.widths, phrase.wordEnds, maxWidth / this.scale);
    this.accent = phrase.chorus ? preset.chorusHighlight : preset.highlight;
    // 虹色は tint で付けるので、元の色は白にしておく
    const accentFill = preset.rainbow ? "#ffffff" : this.accent;
    const text = (ch: string, s: TextStyle) => {
      const t = new Text({ text: ch, style: s });
      t.anchor.set(0.5, 0.5);
      return t;
    };

    lines.forEach((line, li) => {
      const y = (li - (lines.length - 1) / 2) * this.lineHeight;
      const layer = new Container();
      const masked = new Container();
      let x = -line.width / 2;
      for (let i = line.from; i < line.to; i++) {
        const g: Glyph = { x: x + this.widths[i] / 2, y, texts: [], accent: null };
        x += this.widths[i];
        const ch = phrase.chars[i];
        if (preset.mode === "wipe") {
          const t = layer.addChild(text(ch, base));
          const h = masked.addChild(text(ch, style(accentFill)));
          g.texts = [t, h];
          g.accent = h;
        } else if (preset.mode === "write") {
          // 輪郭だけの文字をペン先のマスクで見せ、その上にインクの文字を重ねる
          const outline = text(ch, style({ color: this.accent, alpha: 0 }, { color: this.accent, width: fontSize * 0.035 }));
          const ink = text(ch, style(accentFill));
          masked.addChild(outline);
          layer.addChild(ink);
          g.texts = [outline, ink];
          g.accent = ink;
        } else if (preset.mode === "static") {
          g.texts = [layer.addChild(text(ch, style(phrase.chorus ? this.accent : preset.text)))];
        } else {
          const t = layer.addChild(text(ch, style(accentFill)));
          g.texts = [t];
          g.accent = t;
        }
        this.glyphs[i] = g;
      }
      if (preset.mode === "wipe" || preset.mode === "write") {
        const mask = new Graphics();
        masked.mask = mask;
        // write は輪郭を下、インクを上に重ねる
        if (preset.mode === "write") this.container.addChild(masked, mask, layer);
        else this.container.addChild(layer, masked, mask);
        this.masks.push({ line, y, mask });
      } else {
        this.container.addChild(layer);
      }
    });
    this.fx = preset.sparks || preset.mode === "write" ? this.container.addChild(new Graphics()) : null;
  }

  // exit は退場の進み具合（0〜1）
  update(tMs: number, exit: number): void {
    const { phrase, preset, fontSize } = this;
    this.fx?.clear();
    // write はペン先を歌より先に進める
    const lead = preset.mode === "write" ? WRITE_LEAD_MS : 0;
    for (const { line, y, mask } of this.masks) {
      const left = -line.width / 2;
      const d = wipeX(line, this.widths, phrase.times, tMs + lead);
      mask.clear().rect(left, y - this.lineHeight / 2, d, this.lineHeight).fill(0xffffff);
      if (preset.mode === "write" && d > 0 && d < line.width) {
        const r = fontSize * 0.06;
        this.fx!.circle(left + d, y, r * 2.5).fill({ color: this.accent, alpha: 0.2 });
        this.fx!.circle(left + d, y, r).fill({ color: this.accent, alpha: 0.9 });
      }
    }
    this.glyphs.forEach((g, i) => {
      const seed = this.seed + i;
      const [start] = phrase.times[i];
      const pose = enterPose(preset.mode, tMs, start, seed, fontSize);
      const out = exitPose(preset.motion, exit, seed, fontSize);
      const x = g.x + pose.x + out.x;
      let y = g.y + pose.y + out.y;
      if (preset.wave) y += Math.sin(tMs * 0.005 - i * 0.6) * fontSize * preset.wave;
      for (const t of g.texts) {
        t.position.set(x, y);
        t.rotation = pose.rotation + out.rotation;
        t.scale.set(pose.scale);
        t.alpha = pose.alpha;
      }
      if (preset.mode === "write") g.accent!.alpha = inkAlpha(tMs, start);
      const color = preset.rainbow ? rainbowAt(i, tMs) : this.accent;
      if (preset.rainbow && g.accent) g.accent.tint = color;
      if (preset.sparks) {
        for (const s of sparks(tMs, start, seed, preset.sparks, fontSize)) {
          this.fx!.circle(g.x + s.x, g.y + s.y, s.r).fill({ color, alpha: s.alpha });
        }
      }
    });
  }
}

export class LyricRenderer {
  private readonly views = new Map<number, PhraseView>();
  private readonly phraseLayer = new Container();
  private readonly chorusBackground: Graphics;
  private readonly backdrop: Graphics | null;

  private constructor(
    readonly app: Application,
    private readonly scene: Scene,
    private readonly preset: Preset,
    private readonly font: { family: string; weight: string },
    private readonly width: number,
    private readonly height: number,
  ) {
    app.stage.addChild(gradient(preset.background, width, height));
    this.chorusBackground = gradient(preset.chorusBackground, width, height);
    this.chorusBackground.alpha = 0;
    app.stage.addChild(this.chorusBackground);
    this.backdrop = preset.backdrop ? app.stage.addChild(new Graphics()) : null;
    app.stage.addChild(this.phraseLayer);
  }

  get canvas(): HTMLCanvasElement {
    return this.app.canvas;
  }

  static async create(scene: Scene, settings: VideoSettings): Promise<LyricRenderer> {
    const preset: Preset = PRESETS[settings.preset];
    const font = FONTS[settings.font ?? preset.font];
    const { width, height } = videoSize(settings.aspect, settings.resolution);
    // 画面に出る文字の分だけフォントを読み込んでから、文字幅を測る
    const text = [...new Set(scene.phrases.flatMap((p) => p.chars))].join("");
    await document.fonts.load(`${font.weight} 40px "${font.family}"`, text);
    const app = new Application();
    await app.init({ width, height, antialias: true, autoStart: false, resolution: 1, autoDensity: false });
    return new LyricRenderer(app, scene, preset, font, width, height);
  }

  render(tMs: number): void {
    const { preset, scene, width, height } = this;
    const chorus = chorusIntensity(tMs, scene.chorus, CHORUS_RAMP_MS);
    this.chorusBackground.alpha = chorus;
    if (this.backdrop) {
      drawBackdrop(this.backdrop, preset.backdrop!, tMs, width, height, chorus, mixColor(preset.highlight, preset.chorusHighlight, chorus));
    }
    const fontSize = Math.min(width, height) * preset.fontScale;
    const visible = new Set<number>();
    scene.phrases.forEach((phrase, i) => {
      const life = phraseLife(tMs, phrase.startMs, phrase.endMs, preset.leadMs, preset.holdMs);
      if (!life.visible) return;
      visible.add(i);
      let view = this.views.get(i);
      if (!view) {
        view = new PhraseView(phrase, preset, fontSize, width * MAX_WIDTH_RATIO, this.font.family, this.font.weight, i * SEED_STRIDE);
        this.views.set(i, view);
        this.phraseLayer.addChild(view.container);
      }
      view.update(tMs, life.outProgress);
      const enter = easeOut(life.inProgress);
      const exit = easeOut(life.outProgress);
      const slide = height * SLIDE_RATIO;
      let offsetY = 0;
      let scale = 1;
      if (preset.motion === "slide") offsetY = (1 - enter) * slide - exit * slide;
      else if (preset.motion === "zoom") scale = (0.85 + 0.15 * enter) * (1 + 0.1 * exit);
      view.container.alpha = enter * (1 - exit);
      view.container.scale.set(view.scale * scale);
      view.container.position.set(width / 2, height * preset.y + offsetY);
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
