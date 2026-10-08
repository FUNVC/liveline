// PixiJS による歌詞映像の描画。render(tMs) は時刻だけで絵が決まるようにしてあり、
// プレビューでも書き出しでも同じ関数でフレームを作る。
import {
  Application,
  CanvasTextMetrics,
  Color,
  Container,
  FillGradient,
  Graphics,
  Rectangle,
  Text,
  TextStyle,
  type ColorSource,
  type FillInput,
  type TextStyleFontWeight,
} from "pixi.js";
import { AdvancedBloomFilter, RGBSplitFilter, ShockwaveFilter } from "pixi-filters";
import "@fontsource/noto-sans-jp/700.css";
import "@fontsource/shippori-mincho/700.css";
import "@fontsource/zen-maru-gothic/700.css";
import "@fontsource/klee-one/600.css";
import { ASPECTS, FONTS, PRESETS, videoSize, type Gradient, type Preset, type VideoSettings } from "../shared/presets";
import { drawBackdrop } from "./backdrop";
import { easeOut, enterPose, exitPose, hash01, hitStrength, inkAlpha, latest, sparks, WRITE_LEAD_MS } from "./motion";
import {
  LINE_HEIGHT,
  SCATTER_MAX_SCALE,
  assignScreens,
  breakLines,
  chorusIntensity,
  fitFontSize,
  phraseLife,
  scatterLayout,
  verticalForm,
  wipeX,
  type Box,
  type Line,
  type PhraseMetrics,
  type Scene,
  type ScenePhrase,
} from "./scene";

// 1 画面の幅・高さに対する、歌詞を置ける範囲。64:9 では左右の文字の間に、画面の幅の 14% の余白ができる
const MAX_WIDTH_RATIO = 0.86;
const MAX_HEIGHT_RATIO = 0.8;
// 登場・退場で動く距離（画面の高さに対する割合）
const SLIDE_RATIO = 0.04;
const CHORUS_RAMP_MS = 400;
// 歌うたびの揺れ・色ずれが収まる速さ
const HIT_DECAY_MS = 120;
const SHOCKWAVE_MS = 1200;
const FLASH_DECAY_MS = 300;
// 色ずれ・揺れの向きを変える間隔
const JITTER_STEP_MS = 50;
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

const textStyle = (
  preset: Preset,
  font: { family: string; weight: string },
  fontSize: number,
  fill: FillInput,
  stroke: { color: ColorSource; width: number } | null = preset.outline ? { color: preset.outline, width: fontSize * 0.14 } : null,
) =>
  new TextStyle({
    fontFamily: font.family,
    fontSize,
    fontWeight: font.weight as TextStyleFontWeight,
    fill,
    stroke: stroke ? { ...stroke, join: "round" } : undefined,
  });

// フレーズの文字の幅（横書き）と送り（縦書き）。縦書きで横に寝かせる文字は、横書きの幅がそのまま縦の長さになる
function measurePhrase(phrase: ScenePhrase, preset: Preset, font: { family: string; weight: string }, fontSize: number): PhraseMetrics {
  const base = textStyle(preset, font, fontSize, preset.text);
  const widths = phrase.chars.map((ch) => {
    const w = CanvasTextMetrics.measureText(ch, base).width;
    return w > 0 ? w : fontSize * 0.3;
  });
  const heights = phrase.chars.map((ch, i) => (verticalForm(ch).rotate ? widths[i] : fontSize * 1.05));
  return { widths, heights, wordEnds: phrase.wordEnds };
}

// 曲全体のフォントサイズ。一番長いフレーズが範囲に収まる大きさにする（サビは倍率ぶん広く見込む）。
// 散らばり配置は単語ごとに倍率が掛かるので、最大の倍率でも範囲に収まる大きさにする
function fitUnit(
  scene: Scene,
  preset: Preset,
  font: { family: string; weight: string },
  area: Box,
  screens: number,
): number {
  // 文字幅はフォントサイズに比例するので、測りやすい大きさで測って 1 あたりに直す
  const probe = 100;
  const layout = preset.layout === "vertical" ? "vertical" : "horizontal";
  let size = area.h / LINE_HEIGHT;
  for (const phrase of scene.phrases) {
    const m = measurePhrase(phrase, preset, font, probe);
    const scale = phrase.chorus ? preset.chorusScale : 1;
    const metrics = { ...m, widths: m.widths.map((w) => w / probe), heights: m.heights.map((h) => h / probe) };
    size = Math.min(size, fitFontSize(layout, metrics, { w: area.w / scale, h: area.h / scale }, screens));
  }
  return preset.layout === "scatter" ? size / SCATTER_MAX_SCALE : size;
}

// 1 文字分の表示物。wipe・write は 2 枚の Text を重ねるので、動きは texts の全部に同じだけ付ける。
// x・y・rotation・size は動く前の本来の置き方（size は散らばり配置での単語の倍率）
type Glyph = { x: number; y: number; rotation: number; size: number; texts: Text[]; accent: Text | null };

// 文字が並ぶひと続き。横書きの行・縦書きの列・散らばり配置の単語のどれか。x・y はその中心で、
// 文字は vertical なら上から下、そうでなければ左から右へ advances の幅で並ぶ
type Run = { line: Line; advances: number[]; x: number; y: number; vertical: boolean; size: number };

// 並べる画面。64:9 は 2 画面で、画面の境目をまたがないよう、文字は画面ごとに置く
type Screens = { count: number; width: number };

const sum = (values: number[], from: number, to: number) => values.slice(from, to).reduce((a, b) => a + b, 0);

// 1 フレーズ分の表示物。文字は 1 文字ずつ別の Text にして、歌った分だけ色を変える・文字ごとに動かす、を可能にする
class PhraseView {
  readonly container = new Container();
  // 塗り分け（wipe）・ペン先（write）のマスクを、ひと続きごとに持つ
  private readonly masks: { run: Run; mask: Graphics }[] = [];
  private readonly glyphs: Glyph[] = [];
  // 粒とペン先を描く
  private readonly fx: Graphics | null;
  private readonly lineHeight: number;
  private readonly accent: string;
  readonly scale: number;

  constructor(
    private readonly phrase: ScenePhrase,
    private readonly preset: Preset,
    private readonly fontSize: number,
    area: Box,
    private readonly screens: Screens,
    font: { family: string; weight: string },
    private readonly seed: number,
  ) {
    this.scale = phrase.chorus ? preset.chorusScale : 1;
    const style = (fill: FillInput, stroke?: { color: ColorSource; width: number } | null) =>
      textStyle(preset, font, fontSize, fill, stroke);
    const base = style(preset.text);
    const { widths, heights } = measurePhrase(phrase, preset, font, fontSize);
    const forms = phrase.chars.map(verticalForm);
    this.lineHeight = fontSize * LINE_HEIGHT;
    const runs = this.layout(widths, heights, { w: area.w / this.scale, h: area.h / this.scale });
    this.accent = phrase.chorus ? preset.chorusHighlight : preset.highlight;
    // 虹色は tint で付けるので、元の色は白にしておく
    const accentFill = preset.rainbow ? "#ffffff" : this.accent;
    const text = (ch: string, s: TextStyle) => {
      const t = new Text({ text: ch, style: s });
      t.anchor.set(0.5, 0.5);
      return t;
    };

    for (const run of runs) {
      const layer = new Container();
      const masked = new Container();
      let pos = -run.line.width / 2;
      for (let i = run.line.from; i < run.line.to; i++) {
        const along = (pos + run.advances[i] / 2) * run.size;
        pos += run.advances[i];
        const form = run.vertical ? forms[i] : { rotate: false, dx: 0, dy: 0 };
        const g: Glyph = {
          x: run.vertical ? run.x + form.dx * fontSize * run.size : run.x + along,
          y: run.vertical ? run.y + along + form.dy * fontSize * run.size : run.y,
          rotation: form.rotate ? Math.PI / 2 : 0,
          size: run.size,
          texts: [],
          accent: null,
        };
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
        this.masks.push({ run, mask });
      } else {
        this.container.addChild(layer);
      }
    }
    this.fx = preset.sparks || preset.mode === "write" ? this.container.addChild(new Graphics()) : null;
  }

  // 画面 screen の中心の x（フレーズの中心から、サビの倍率を掛ける前の値）。倍率を掛けたあとに画面の中心へ来るようにする
  private screenX(screen: number): number {
    return ((screen - (this.screens.count - 1) / 2) * this.screens.width) / (this.phrase.chorus ? this.preset.chorusScale : 1);
  }

  // 並べ方ごとに、文字のひと続きを作る。area は 1 画面ぶんの、フレーズを置ける範囲
  private layout(widths: number[], heights: number[], area: Box): Run[] {
    const { phrase, preset, lineHeight, screens } = this;
    if (preset.layout === "vertical") {
      // 右の列から読むので、最初の列を右端（画面が複数なら右の画面）に置く
      const cols = assignScreens(breakLines(heights, phrase.wordEnds, area.h), heights, phrase.wordEnds, screens.count);
      return cols.map(({ line, screen }) => {
        const flipped = screens.count - 1 - screen;
        const inScreen = cols.filter((c) => c.screen === screen);
        return {
          line,
          advances: heights,
          x: this.screenX(flipped) + ((inScreen.length - 1) / 2 - inScreen.findIndex((c) => c.line === line)) * lineHeight,
          y: 0,
          vertical: true,
          size: 1,
        };
      });
    }
    if (preset.layout === "scatter") {
      const words = phrase.wordEnds.map((to, k) => ({ from: k === 0 ? 0 : phrase.wordEnds[k - 1], to }));
      // 画面が複数なら、前の単語を左、後ろの単語を右の画面に散らす
      const perScreen = Math.ceil(words.length / screens.count);
      return Array.from({ length: screens.count }, (_, screen) => {
        const group = words.slice(screen * perScreen, (screen + 1) * perScreen);
        const spots = scatterLayout(
          group.map(({ from, to }) => ({
            horizontal: { w: sum(widths, from, to), h: lineHeight },
            vertical: { w: lineHeight, h: sum(heights, from, to) },
            chars: phrase.chars.slice(from, to).filter((ch) => ch.trim() !== "").length,
          })),
          area,
          this.seed + screen * perScreen,
        );
        return group.map(({ from, to }, k) => {
          const { x, y, scale, vertical } = spots[k];
          const advances = vertical ? heights : widths;
          return { line: { from, to, width: sum(advances, from, to) }, advances, x: this.screenX(screen) + x, y, vertical, size: scale };
        });
      }).flat();
    }
    const lines = assignScreens(breakLines(widths, phrase.wordEnds, area.w), widths, phrase.wordEnds, screens.count);
    return lines.map(({ line, screen }) => {
      const inScreen = lines.filter((l) => l.screen === screen);
      return {
        line,
        advances: widths,
        x: this.screenX(screen),
        y: (inScreen.findIndex((l) => l.line === line) - (inScreen.length - 1) / 2) * lineHeight,
        vertical: false,
        size: 1,
      };
    });
  }

  // exit は退場の進み具合（0〜1）
  update(tMs: number, exit: number): void {
    const { phrase, preset, fontSize } = this;
    this.fx?.clear();
    // write はペン先を歌より先に進める
    const lead = preset.mode === "write" ? WRITE_LEAD_MS : 0;
    for (const { run, mask } of this.masks) {
      const length = run.line.width * run.size;
      const thick = this.lineHeight * run.size;
      const d = wipeX(run.line, run.advances, phrase.times, tMs + lead) * run.size;
      // ひと続きの先頭からの距離 a の位置
      const at = (a: number) => (run.vertical ? { x: run.x, y: run.y - length / 2 + a } : { x: run.x - length / 2 + a, y: run.y });
      const head = at(0);
      if (run.vertical) mask.clear().rect(head.x - thick / 2, head.y, thick, d).fill(0xffffff);
      else mask.clear().rect(head.x, head.y - thick / 2, d, thick).fill(0xffffff);
      if (preset.mode === "write" && d > 0 && d < length) {
        const pen = at(d);
        const r = fontSize * 0.06 * run.size;
        this.fx!.circle(pen.x, pen.y, r * 2.5).fill({ color: this.accent, alpha: 0.2 });
        this.fx!.circle(pen.x, pen.y, r).fill({ color: this.accent, alpha: 0.9 });
      }
    }
    this.glyphs.forEach((g, i) => {
      const seed = this.seed + i;
      const unit = fontSize * g.size;
      const [start] = phrase.times[i];
      const pose = enterPose(preset.mode, tMs, start, seed, unit);
      const out = exitPose(preset.motion, exit, seed, unit);
      const x = g.x + pose.x + out.x;
      let y = g.y + pose.y + out.y;
      if (preset.wave) y += Math.sin(tMs * 0.005 - i * 0.6) * unit * preset.wave;
      for (const t of g.texts) {
        t.position.set(x, y);
        t.rotation = g.rotation + pose.rotation + out.rotation;
        t.scale.set(g.size * pose.scale);
        t.alpha = pose.alpha;
      }
      if (preset.mode === "write") g.accent!.alpha = inkAlpha(tMs, start);
      const color = preset.rainbow ? rainbowAt(i, tMs) : this.accent;
      if (preset.rainbow && g.accent) g.accent.tint = color;
      if (preset.sparks) {
        for (const s of sparks(tMs, start, seed, preset.sparks, unit)) {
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
  // 模様は画面ごとに描く（64:9 は、模様が画面の境目をまたがないようにするため）
  private readonly backdrops: Graphics[];
  private readonly flash: Graphics | null;
  private readonly bloom: AdvancedBloomFilter | null;
  private readonly rgbSplit: RGBSplitFilter | null;
  private readonly shockwave: ShockwaveFilter | null;
  // 文字の歌い始めとフレーズの歌い始め（昇順）。揺れ・衝撃波のきっかけに使う
  private readonly charStarts: number[];
  private readonly phraseStarts: number[];
  private readonly unit: number;
  private readonly screens: Screens;
  // 1 画面に歌詞を置ける範囲
  private readonly area: Box;

  private constructor(
    readonly app: Application,
    private readonly scene: Scene,
    private readonly preset: Preset,
    private readonly font: { family: string; weight: string },
    private readonly width: number,
    private readonly height: number,
    screenCount: number,
  ) {
    this.screens = { count: screenCount, width: width / screenCount };
    // 縦位置が中央から離れているほど、上下に置ける高さは狭くなる
    const room = Math.min(1, 2 * Math.min(preset.y, 1 - preset.y));
    this.area = { w: this.screens.width * MAX_WIDTH_RATIO, h: height * MAX_HEIGHT_RATIO * room };
    this.unit = fitUnit(scene, preset, font, this.area, screenCount);
    this.charStarts = scene.phrases.flatMap((p) => p.times.map(([s]) => s)).sort((a, b) => a - b);
    this.phraseStarts = scene.phrases.map((p) => p.startMs);
    const screen = new Rectangle(0, 0, width, height);

    // 衝撃波は背景ごと歪めるので、文字と背景をまとめた world にかける
    const world = new Container();
    world.addChild(gradient(preset.background, width, height));
    this.chorusBackground = world.addChild(gradient(preset.chorusBackground, width, height));
    this.chorusBackground.alpha = 0;
    this.backdrops = [];
    if (preset.backdrop) {
      for (let i = 0; i < screenCount; i++) {
        const g = world.addChild(new Graphics());
        g.position.x = i * this.screens.width;
        if (screenCount > 1) {
          // 放射状の線などが隣の画面へはみ出さないよう、画面の範囲で切る
          const clip = world.addChild(new Graphics().rect(g.position.x, 0, this.screens.width, height).fill(0xffffff));
          g.mask = clip;
        }
        this.backdrops.push(g);
      }
    }
    // 揺れ・拡大を画面の中心を基準にかける
    this.phraseLayer.pivot.set(width / 2, height / 2);
    this.phraseLayer.position.set(width / 2, height / 2);
    world.addChild(this.phraseLayer);
    app.stage.addChild(world);

    this.bloom = preset.bloom
      ? new AdvancedBloomFilter({ threshold: 0.15, bloomScale: 1.2, brightness: 1, blur: Math.min(width, height) * 0.01, quality: 6 })
      : null;
    this.rgbSplit = preset.glitch ? new RGBSplitFilter() : null;
    const phraseFilters = [this.bloom, this.rgbSplit].filter((f) => f !== null);
    if (phraseFilters.length > 0) {
      this.phraseLayer.filters = phraseFilters;
      // 文字の外に広がる光や色ずれが切れないよう、画面全体を対象にする
      this.phraseLayer.filterArea = screen;
    }
    // 衝撃波は中心から画面全体へ広がり、画面の境目をまたぐので、2 画面では使わない
    this.shockwave = null;
    this.flash = null;
    if (preset.impact) {
      if (screenCount === 1) {
        const m = Math.min(width, height);
        this.shockwave = new ShockwaveFilter({
          center: { x: width / 2, y: height * preset.y },
          speed: Math.max(width, height) * 0.8,
          amplitude: m * 0.03,
          wavelength: m * 0.15,
        });
        world.filters = [this.shockwave];
        world.filterArea = screen;
      }
      this.flash = app.stage.addChild(new Graphics().rect(0, 0, width, height).fill(0xffffff));
    }
    if (preset.glitch) {
      // 走査線。動かないので一度だけ描く
      const step = Math.max(3, Math.round(height / 270));
      const scan = new Graphics();
      for (let y = 0; y < height; y += step) scan.rect(0, y, width, step / 2);
      app.stage.addChild(scan.fill({ color: 0x000000, alpha: 0.25 }));
    }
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
    return new LyricRenderer(app, scene, preset, font, width, height, ASPECTS[settings.aspect].screens);
  }

  render(tMs: number): void {
    const { preset, scene, width, height, unit } = this;
    const chorus = chorusIntensity(tMs, scene.chorus, CHORUS_RAMP_MS);
    this.chorusBackground.alpha = chorus;
    const backdropColor = mixColor(preset.highlight, preset.chorusHighlight, chorus);
    for (const g of this.backdrops) drawBackdrop(g, preset.backdrop!, tMs, this.screens.width, height, chorus, backdropColor);
    const visible = new Set<number>();
    scene.phrases.forEach((phrase, i) => {
      const life = phraseLife(tMs, phrase.startMs, phrase.endMs, preset.leadMs, preset.holdMs);
      if (!life.visible) return;
      visible.add(i);
      let view = this.views.get(i);
      if (!view) {
        view = new PhraseView(phrase, preset, unit, this.area, this.screens, this.font, i * SEED_STRIDE);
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
    this.applyHits(tMs);
    this.app.render();
  }

  // 歌うたびに起きる揺れ・色ずれ・衝撃波・フラッシュ
  private applyHits(tMs: number): void {
    const { preset, unit, width, height } = this;
    const hit = hitStrength(this.charStarts, tMs, HIT_DECAY_MS);
    const step = Math.floor(tMs / JITTER_STEP_MS);
    const jitter = (k: number) => hash01(step, k) - 0.5;
    let shakeX = 0;
    let shakeY = 0;
    let zoom = 1;
    if (preset.impact) {
      zoom = 1 + 0.06 * hit;
      shakeX = jitter(1) * unit * 0.25 * hit;
      shakeY = jitter(2) * unit * 0.25 * hit;
    }
    if (this.rgbSplit) {
      const amount = unit * (0.02 + 0.12 * hit);
      this.rgbSplit.red = { x: jitter(3) * 2 * amount, y: jitter(4) * amount * 0.3 };
      this.rgbSplit.blue = { x: jitter(5) * 2 * amount, y: jitter(6) * amount * 0.3 };
      // 強く歌い始めた直後は、ときどき文字ごと横に飛ぶ
      if (hit > 0.4 && jitter(7) < 0) shakeX += jitter(8) * unit * 0.5;
    }
    // 2 画面では、文字が画面の境目へ寄らないよう横には揺らさない
    if (this.screens.count > 1) shakeX = 0;
    this.phraseLayer.position.set(width / 2 + shakeX, height / 2 + shakeY);
    this.phraseLayer.scale.set(zoom);
    if (this.bloom) this.bloom.bloomScale = 1.2 + 0.8 * hit;
    if (this.shockwave) {
      const start = latest(this.phraseStarts, tMs);
      const since = start === null ? Infinity : tMs - start;
      this.shockwave.enabled = since < SHOCKWAVE_MS;
      if (this.shockwave.enabled) this.shockwave.time = since / 1000;
    }
    if (this.flash) {
      const chorusStarts = this.scene.chorus.map((c) => c.startMs);
      this.flash.alpha = 0.7 * hitStrength(chorusStarts, tMs, FLASH_DECAY_MS);
    }
  }

  destroy(): void {
    this.app.destroy(true, { children: true });
  }
}
