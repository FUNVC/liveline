// frontend と server が共有する API の型

export type AudioInfo = {
  path: string;
  originalName: string;
  durationMs: number;
  sha256: string;
};

// 歌声で確認した結果（ローカル音源のミリ秒）。画面で持ち、楽曲には保存しない
export type CheckResult = {
  // [時刻, 強さ]
  onsets: [number, number][];
  // 発声区間の [開始, 終了]
  segments: [number, number][];
  // 単語の開始（キーは "フレーズ番号-単語番号"）を強制アラインメントで求めた位置
  forced: Record<string, number>;
};

export type Job = {
  status: "running" | "done" | "failed" | "cancelled";
  stage: string;
  error: string | null;
  result: CheckResult | null;
};

// server が中身を解釈する project.json のフィールド。残りは frontend だけが知る
export type ProjectCore = {
  schemaVersion: number;
  id: string;
  name: string;
  audio: AudioInfo | null;
};

export type SplitPhrase = { words: string[]; blockStart: boolean };

// 一覧のうち、ファイルが壊れていて読めない 1 件。名前も読めないので、id と理由（画面に出す文）だけを持つ。
// 1 件のために一覧全体を失敗させないよう、一覧はこれを混ぜて返す。"error" in s で見分ける
export type UnreadableSummary = { id: string; error: string };

export type ProjectSummary = { id: string; name: string } | UnreadableSummary;

// 素材のバージョン。曲ごとの台帳（lives/<ライブ>/songs/<曲>/versions.json）に追記だけして、上書きしない
type VersionBase = {
  id: string;
  // 画面に出す名前
  name: string;
  // 登録日時（ISO 8601）
  createdAt: string;
  // 曲のディレクトリからの相対パス
  file: string;
};

type VideoVersionBase = VersionBase & {
  durationMs: number;
  width: number;
  height: number;
  fps: number;
};

// リリックビデオ。アプリで書き出したものは、制作元との差を見つけるため、書き出し時点の音源と歌詞の内容のハッシュを持つ。
// 外から取り込んだ動画は歌詞から作ったものではないので、これらを持たない
export type LyricVersion = VideoVersionBase & { kind: "lyric" } & (
    | {
        source: "export";
        audioSha256: string;
        sceneHash: string;
        // 書き出しの内容（描画内容・設定・尺・音源）のハッシュ。同じ書き出しを二重に登録しないため
        signature: string;
      }
    | { source: "import" }
  );

// lit は、Blender でムービングLEDを焼き込んだ映像かどうか
export type MotionVersion = VideoVersionBase & { kind: "motion"; lit: boolean };

// 照明の演出データ（file は LightingData の JSON）。拍を検出した音源が、曲の音源と違うと警告するため audioSha256 を持つ
export type LightingVersion = VersionBase & { kind: "lighting"; audioSha256: string };

export type AssetVersion = LyricVersion | MotionVersion | LightingVersion;

export type Rgb = [number, number, number];

// 明るさの変わり方。選ばれた器具が、1 ステップの間にどう明るさを変えるか
export const ENVELOPES = ["hold", "flash", "smooth", "pulse"] as const;
export type Envelope = (typeof ENVELOPES)[number];

// ライトの選ばれ方。どの器具が、どの順で選ばれるか。flow は選ばずに、全部の器具が順にずれて動く
export const SELECTS = ["all", "alternate", "random", "chase", "fill", "flow"] as const;
export type Select = (typeof SELECTS)[number];

// 器具の並びに沿って動く光り方の向き。right は a→h、outward は中央から両端へ
export const DIRECTIONS = ["right", "left", "outward", "inward"] as const;
export type Direction = (typeof DIRECTIONS)[number];

// 色の付け方。single は color の 1 色、alternate は器具を 1 台おきに color・color2、split は左半分が color・右半分が color2、
// rainbow は器具ごとに色相をずらして、全体がゆっくり流れる
export const PALETTES = ["single", "alternate", "split", "rainbow"] as const;
export type Palette = (typeof PALETTES)[number];

// 照明器具に出す色の作り方。明るさの変わり方・ライトの選ばれ方・向き・色の付け方の組み合わせで決まる。
// speed は「渡す時刻の単位あたりの周期の数」で、演出テストでは回/秒、演出データでは回/小節
export type Effect = {
  envelope: Envelope;
  select: Select;
  direction: Direction;
  palette: Palette;
  speed: number;
  color: Rgb;
  // alternate・split のときの 2 色目
  color2: Rgb;
  // alternate・split のとき、color と color2 が入れ替わる速さ。speed と同じ単位。0 は入れ替えない
  colorRhythm: number;
  // 追加パルス。入れると、ほかで決まった明るさに、さらに pulseSpeed の速さのパルス（頭でパッと点き、終わりに向けて暗くなる）を掛ける。
  // 速さは speed と同じ単位。LEDパーライトだけで使う
  pulseOn: boolean;
  pulseSpeed: number;
  // 0〜1
  brightness: number;
};

// 照明のグループ。グループごとに演出のレーンを持つ
export const LIGHT_GROUPS = ["parLight", "panelFx", "starLed", "movingLed"] as const;
export type LightGroup = (typeof LIGHT_GROUPS)[number];

// ムービングLEDの向きの動かし方。fixed は止めたまま、sweep は左右に振る、circle は円を描く
export const MOVING_MOTIONS = ["fixed", "sweep", "circle"] as const;
export type MovingMotion = (typeof MOVING_MOTIONS)[number];

export type MovingEffect = Effect & {
  motion: MovingMotion;
  // 中心の向き（度）。tilt 0 は真下、tilt が増えるとカメラ側へ倒れ、pan はその倒れる向きを真上から見て回す（+ でカメラから見て右）
  pan: number;
  tilt: number;
  // sweep・circle の振れ幅（度）
  range: number;
};

export const LIGHTING_SCHEMA_VERSION = 7;

// 拍 1 つを分けるマスの数。レーンは、マスごとに演出を持つ（4/4 なら、1 マスが 1 小節の 1/8）
export const CELLS_PER_BEAT = 2;

// 曲ごとの照明の演出。拍を検出し、グループごとのレーンでマスごとに演出を割り当てる
export type LightingData = {
  schemaVersion: typeof LIGHTING_SCHEMA_VERSION;
  // 拍を検出した音源
  audioSha256: string;
  // 拍の並びを作ったテンポ。分からなければ null
  bpm: number | null;
  // 各拍の時刻（秒）。昇順
  beats: number[];
  beatsPerBar: number;
  // 小節の 1 拍目にあたる拍の番号（表示用）
  firstBarBeat: number;
  // グループごとのマスごとの演出。どのレーンも beats の長さ × CELLS_PER_BEAT で、null は消灯
  lanes: {
    parLight: (Effect | null)[];
    panelFx: (Effect | null)[];
    starLed: (Effect | null)[];
    movingLed: (MovingEffect | null)[];
  };
};

// モーション映像に使える解像度（16:9 の 1080p・1440p・2160p）
export const MOTION_SIZES: readonly (readonly [width: number, height: number])[] = [
  [1920, 1080],
  [2560, 1440],
  [3840, 2160],
];

// モーション映像の尺が曲の尺とこれ以上ずれていたら、画面で警告する
export const MOTION_DURATION_TOLERANCE_MS = 500;

// バージョンの選択に入れる「最新」。再生やパッケージの書き出しのたびに、その時点で一番新しいバージョンに決まる
export const LATEST_VERSION = "latest";

// ライブで使う素材のバージョンは、曲ごとに選ぶ。バージョンの id か LATEST_VERSION。未選択は null
export type SetlistItem = {
  id: string;
  songId: string;
  lyricVersionId: string | null;
  motionVersionId: string | null;
  // 照明は必須ではない。未選択の曲は消灯
  lightingVersionId: string | null;
  // 動画の位置 = 曲の位置 + オフセット。動画の頭に曲より前の部分がある素材は、プラスにする
  lyricOffsetMs: number;
  motionOffsetMs: number;
};

// 選択（id・最新・未選択）が指すバージョン。台帳は追記順なので、最新は種類が合う最後のもの。なければ undefined
export function resolveVersion<K extends AssetVersion["kind"]>(
  ledger: readonly AssetVersion[],
  kind: K,
  choice: string | null,
): Extract<AssetVersion, { kind: K }> | undefined {
  const ofKind = ledger.filter((v): v is Extract<AssetVersion, { kind: K }> => v.kind === kind);
  return choice === LATEST_VERSION ? ofKind[ofKind.length - 1] : ofKind.find((v) => v.id === choice);
}

// 曲間の映像の切り替え方式。音声は方式によらず、通常の音量で最後まで再生して次曲へつなぐ
export type TransitionMode = "cut" | "fadeOutIn" | "crossfade";

// 開始前・終了後の画像。リリック 2 画面は共通、モーション画面は別の画像
export const LIVE_IMAGE_SLOTS = ["standbyLyric", "standbyMotion", "endLyric", "endMotion"] as const;
export type LiveImageSlot = (typeof LIVE_IMAGE_SLOTS)[number];

// 映像を出す画面。リリックは 2 画面、モーションは 1 画面
export const OUTPUT_ROLES = ["lyricA", "lyricB", "motion"] as const;
export type OutputRole = (typeof OUTPUT_ROLES)[number];

// 照明器具。器具の本体に貼ったラベル（a〜h）ごとに、開始アドレスと遅延を持つ。
// 使うチャンネルは CH1〜4（明るさ・R・G・B）だけなので、機種の定義は持たない
export const FIXTURE_IDS = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;
export type FixtureId = (typeof FIXTURE_IDS)[number];

export type FixtureSettings = {
  // DMX の開始アドレス。未設定（その器具は使わない）は null
  address: number | null;
  // 値を送ってから光るまでの遅れ（ミリ秒）。照明をこの分だけ前倒しで出す
  delayMs: number;
  // 値の変化をなだらかにする時間（ミリ秒）。値の変化に内蔵のフェードがかかる器具と見た目を揃えるため、かからない器具に仮想のフェードを足す。0 なら足さない
  fadeMs: number;
};

// CH1〜4 の 4 チャンネルが 512 に収まる最大の開始アドレス
export const MAX_ADDRESS = 509;

// 出力の設定（画面の割り当て、音声出力、映像のタイミング補正、照明器具）。会場ごとに機材が違うので、ライブごとに持つ
export type OutputSettings = {
  // OS のディスプレイ id。未割り当ては null
  displayIds: Record<OutputRole, string | null>;
  // 音声の出力先。null は OS の既定
  audioDeviceId: string | null;
  // 音声に対する映像の補正。プラスで映像を進める（表示が遅い機器を補う）
  offsetsMs: Record<OutputRole, number>;
  // リリックビデオの映像の明るさ（0〜1）。パネルFX・スターLEDは常に 100%
  lyricBrightness: number;
  // フェード補正。入れると、器具ごとの fadeMs の分だけ、値の変化に仮想のフェードを足す。切ると、fadeMs は使わない
  fadeCorrection: boolean;
  lightingEnabled: Record<LightGroup, boolean>;
  fixtures: Record<FixtureId, FixtureSettings>;
};

export const DEFAULT_LYRIC_BRIGHTNESS = 0.7;

export const DEFAULT_OUTPUT_SETTINGS: OutputSettings = {
  displayIds: { lyricA: null, lyricB: null, motion: null },
  audioDeviceId: null,
  offsetsMs: { lyricA: 0, lyricB: 0, motion: 0 },
  lyricBrightness: DEFAULT_LYRIC_BRIGHTNESS,
  fadeCorrection: true,
  lightingEnabled: { parLight: true, panelFx: true, starLed: true, movingLed: true },
  fixtures: Object.fromEntries(FIXTURE_IDS.map((id) => [id, { address: null, delayMs: 0, fadeMs: 0 }])) as Record<FixtureId, FixtureSettings>,
};

export type LiveSettings = {
  transition: {
    mode: TransitionMode;
    // fadeOutIn で前曲の末尾を暗くする時間
    fadeOutSec: number;
    // fadeOutIn で次曲の冒頭を明るくする時間。crossfade の溶け込む時間にも使う
    fadeInSec: number;
  };
  // 最終曲の終了後、黒から終了画像へフェードインする時間
  endFadeSec: number;
  // lives/<id>/images/ にある画像のファイル名。未指定は null。画像の登録は専用の API で行う
  images: Record<LiveImageSlot, string | null>;
  outputs: OutputSettings;
};

export const MAX_FADE_SEC = 10;

export const DEFAULT_LIVE_SETTINGS: LiveSettings = {
  transition: { mode: "fadeOutIn", fadeOutSec: 1, fadeInSec: 1 },
  endFadeSec: 1,
  images: { standbyLyric: null, standbyMotion: null, endLyric: null, endMotion: null },
  outputs: DEFAULT_OUTPUT_SETTINGS,
};

export type Live = {
  id: string;
  name: string;
  setlist: SetlistItem[];
  settings: LiveSettings;
};

// 取り込む zip と、いまのライブの違い。同じライブがすでにあるときに、zip から取り込む要素を選ぶのに使う。
// 同じ内容の要素は含めない
export type PackageElement = {
  // 取り込む要素を指す。取り込みの API に、選んだ key を渡す
  key: string;
  label: string;
  // new は、いまのライブにないもの。different は、いまのライブにもあって、内容が違うもの
  state: "new" | "different";
  detail?: string;
  // zip 側と、いまのライブ側の最終更新（ISO 8601）。ライブ側にないときは null
  incomingAt: string;
  localAt: string | null;
  bytes: number;
  // 最初に選んでおくか。新しいもの、zip のほうが新しいものは true
  suggested: boolean;
};

export type PackageSongDiff = { songId: string; name: string; elements: PackageElement[] };

export type PackageDiff = {
  liveId: string;
  name: string;
  // ライブ全体の要素（セットリストの構成・切り替えの設定・画像）
  live: PackageElement[];
  songs: PackageSongDiff[];
  // zip の曲のうち、いまのライブと変わらない曲の数
  unchangedSongs: number;
};

export type LiveSummary = { id: string; name: string } | UnreadableSummary;
