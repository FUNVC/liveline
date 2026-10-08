# 照明の拡張（パネルFX・スターLED・ムービングLED）の計画

## 目的と前提

いまの照明は、実機の LEDパーライト 8 台（a〜h）を DMX で動かすだけ。これに、リリックビデオの画面に描く照明と、モデルビデオに入れる照明を足す。あわせて、曲ページのタブを整理し、映像の取り込み・使用バージョンの選択を曲ページに移す。

- ライトの種類・台数・配置は仮。増やす・減らすときは配置定義（`frontend/src/lighting/rig.ts`）を直すだけで済む構造にする。
- ライブごとの配置の違いは考えない。配置定義は 1 つだけ持つ。
- 画面に出す名前は「リリックビデオ（左）」「リリックビデオ（右）」「モデルビデオ」に揃える。コード上の id（`lyricA` = 左、`lyricB` = 右、`motion`）は変えない。

## ライトの種類

| 名前 | 置き場所 | 出し方 |
| --- | --- | --- |
| LEDパーライト | 実機 8 台（a〜h） | いまと同じく DMX で出す |
| パネルFX | リリックビデオの左右の画面それぞれの上下に 4 枚ずつ、合計 16 枚 | 出力画面で、映像の上に 100% の明るさで描き、周りに色を薄く滲ませる |
| スターLED | リリックビデオの上下の空き部分に、ランダムな位置で点在 | 出力画面で描く。暗闇の星のような小さな点で、100% の明るさ＋薄い滲み。色は全体で 1 色 |
| ムービングLED | モデルビデオの画面上部に 4 台 | アプリではプレビューだけ描く。本番は Blender で描画するので、指示ファイル（JSON）を書き出す |

## 決まっていること

- **リリックビデオは 3840×540 の横長 1 本**にする。左半分をリリックビデオ（左）、右半分をリリックビデオ（右）に出す。各画面（1920×1080）では中央の y=270〜810 に置き、上下 270px ずつの空きにパネルFXとスターLEDを置く。
- **照明は出力画面でリアルタイムに合成する。** 書き出す動画には焼き込まない。照明だけを直しても、映像を書き出し直さなくて済むため。
- **リリックビデオの明るさは既定 70%**。ライブの出力の設定（`settings.outputs.lyricBrightness`、0〜1）に持ち、ライブの照明プロファイルで変えられるようにする。パネルFX・スターLEDは常に 100%。
- **Blender 向けの指示はフレームごとのサンプル**にする（モデルビデオの fps で、台ごとに向き・色・明るさを毎フレーム並べる）。
- **使用バージョンの選択は曲ページに移す。** セットリスト画面のリリック映像・モーション映像・照明の 3 列は消す。保存先は今と同じ `SetlistItem` の `lyricVersionId` / `motionVersionId` / `lightingVersionId`。
- **リリックビデオも外部の動画を取り込める**ようにする（モデルビデオと同じく）。
- **スターLEDとムービングLEDの光り方は最小限だけ決める。** 本格的な設計は別の計画にする。
- **既存の照明データ（schemaVersion 2）は、読み込むときに v3 に変換する。** v2 の `steps` を LEDパーライトのレーンに入れ、ほかのレーンは空（消灯）にする。
- **「NO VIDEO」は画面の中のプレビューだけ**に使う（照明タブ、タイムラインのプレビュー、映像タブ）。本番の再生は今のまま、リリックビデオ・モデルビデオが選ばれていない曲があれば `playback/plan.ts` の問題として扱い、再生を始めさせない。
- **モデルビデオは、照明入りかどうかをバージョンごとに持つ。** Blender でムービングLEDを焼き込んだ映像と、焼き込む前の映像を、同じ「モデルビデオ」のバージョンとして登録し、取り込むときに「照明入り」を指定する（`MotionVersion` に `lit: boolean`）。本番で使うバージョンの選択は 1 つのまま。照明入りのバージョンを選んでいるとき、タイムラインのプレビューではムービングLEDを描かない（二重にしないため）。映像タブのプレビューは、どちらのバージョンでもアプリ側で照明を足さずにそのまま出す。

## 配置定義（rig）

`frontend/src/lighting/rig.ts` に、ライトのグループと各ライトの位置をまとめる。プレビュー・出力画面・Blender 書き出しがすべてここを見る。

```ts
export const LIGHT_GROUPS = ["parLight", "panelFx", "starLed", "movingLed"] as const;
export type LightGroup = (typeof LIGHT_GROUPS)[number];

// リリックビデオの各画面での、映像を置く帯（1920×1080 の座標）
export const LYRIC_BAND = { y: 270, height: 540 };

type ScreenRect = { screen: "lyricA" | "lyricB"; x: number; y: number; w: number; h: number };
type ScreenPoint = { screen: "lyricA" | "lyricB"; x: number; y: number; r: number };

export const RIG = {
  parLight: { label: "LEDパーライト", count: FIXTURE_IDS.length },
  panelFx: { label: "パネルFX", fixtures: ScreenRect[] },   // 16 枚
  starLed: { label: "スターLED", fixtures: ScreenPoint[] }, // 種を固定した乱数で作る
  // position はステージ座標（メートル）。下の「ステージ座標」を参照
  movingLed: { label: "ムービングLED", beamAngle: 15, fixtures: { id: string; position: [x: number, y: number, z: number] }[] },
};
```

### ステージ座標（ムービングLED）

ムービングLEDはキャラクターや床に光を当てるので、画面上の位置ではなく 3D の位置で持つ。プレビューも Blender もこの定義を使う。

- 単位はメートル。原点はステージの床の中央。
- x は + がカメラから見て右、y は + がカメラから遠ざかる向き（奥）、z は + が上。床は z = 0。
- 4 台は仮に `[-3, 0, 4]`・`[-1, 0, 4]`・`[1, 0, 4]`・`[3, 0, 4]`（キャラクターの真上の高さ 4m に横 1 列）に置く。Blender のシーンに合わせて、受け取る側と詰めてから直す。
- 光の向き（単位ベクトル）は pan・tilt（度）から次で決める。tilt 0 は真下、tilt が増えるとカメラ側へ倒れ、pan はその倒れる向きを真上から見て回す（+ でカメラから見て右）。

  ```
  d = ( sin(tilt)·sin(pan),  −sin(tilt)·cos(pan),  −cos(tilt) )
  ```

  pan 0・tilt 30 なら、真下から 30 度カメラ側に倒れた向き。tilt 0 のときは pan によらず真下。
- `beamAngle` は光の円錐の開き（度、全角）。
- 画面のプレビューは、この 3D の位置を正面から見た図（x を横、z を縦、y は無視）として描く。灯体の位置から向き `d` に伸ばし、床（z = 0）と交わる点に楕円を描く。

- 演出（`renderEffect(effect, t, i, n)`）に渡す並び順 `i` は、どのグループも「左の画面の左端 → 右の画面の右端」とする。
  - パネルFXは上の列・下の列それぞれ 8 枚を左から 0〜7 とし、上下で同じ `i` を同じ色にする（`n = 8`）。上下を別にしたくなったら、そのときにレーンを分ける。
  - スターLEDは、x の小さい順に並べる。
- パネルFXの寸法・間隔、スターLEDの数（仮に上下・左右の空き 4 か所で 12 個ずつ、計 48 個）は仮の値で置き、実物を見て直す。
- スターLEDの位置は、種を固定した乱数（mulberry32 など、数行で書ける関数）で作る。プレビューと出力画面で同じ位置になる。

## 演出データ（schemaVersion 3）

`packages/shared/src/index.ts` の `LightingData` を、グループごとのレーンを持つ形に変える。拍（`beats`）・小節（`beatsPerBar`・`firstBarBeat`）は全レーンで共有する。

```ts
// ムービングLEDの向きの動かし方。fixed は止めたまま、sweep は左右に振る、circle は円を描く
export const MOVING_MOTIONS = ["fixed", "sweep", "circle"] as const;
export type MovingEffect = Effect & {
  motion: MovingMotion;
  // 中心の向き（度）。定義は「ステージ座標」のとおり
  pan: number;
  tilt: number;
  // sweep・circle の振れ幅（度）
  range: number;
};

export const LIGHTING_SCHEMA_VERSION = 3;
export type LightingData = {
  schemaVersion: 3;
  audioSha256: string; bpm: number | null; beats: number[]; beatsPerBar: number; firstBarBeat: number;
  lanes: {
    parLight: (Effect | null)[];
    panelFx: (Effect | null)[];
    starLed: (Effect | null)[];
    movingLed: (MovingEffect | null)[];
  };
};
```

- v2 → v3 の変換は `upgradeLighting(value)`（`frontend/src/lighting/editing.ts`）に置き、照明データを読むすべての入口で通す：`project.lighting`（`useLightingDraft`）、`api.getLighting`、`lighting/engine.ts` の `loadTracks`、出力画面での読み込み。
- server の検査（`backend/server/src/lighting.ts` の `parseLightingData`）は v3 だけを受け付ける形に書き換え、`parseMovingEffect` を足す。各レーンの長さは `beats` と同じにする。保存は常に v3 なので、v2 を受け付ける必要はない。
- `compileTrack`（`frontend/src/lighting/track.ts`）は、1 本のレーン（`steps` と比較関数）を受け取る形にし、`compileLanes(data)` でグループごとの `Track` をまとめて作る。`sameEffect` はムービング用の項目も比べる版を足す。

## 光り方（最小限）

- **LEDパーライト・パネルFX**：いまの `Effect`（光り方 × 向き × 色の付け方）をそのまま使う。
- **スターLED**：`Effect` を使う。色の付け方は `single` に固定し、光り方は `solid` / `flash` / `pulse` / `sparkle`（瞬き）に絞る。画面で選べる項目もこれに合わせる。
- **ムービングLED**：向きは `frontend/src/lighting/moving.ts` の純関数 `movingAt(effect, bars, i, n) => { pan, tilt, color, intensity }` で決める。
  - 色と強さは分けて持つ。`renderEffect` は明るさを RGB に掛けた値を返すので、その結果から `intensity = max(R, G, B) / 255`（0〜1）、`color = RGB ÷ intensity`（いちばん強い成分が 255 になる色）に分ける。消灯（intensity 0）のときの color は `[0, 0, 0]`。明るさは intensity だけに入り、color には入らないので、二重に暗くならない。
  - 画面のプレビューは `color × intensity` で描く（ほかのライトと同じ見え方）。
  - `fixed`：`pan` / `tilt` のまま。
  - `sweep`：`pan ± range` を速さ（回/小節）で往復する。
  - `circle`：`pan` / `tilt` を中心に半径 `range` で回る。
  - 向き（`direction`）は、台ごとの位相のずらし方に使う（right なら左の台から順に遅れる）。

## 光の計算と描画

- `frontend/src/lighting/stage.ts`：レーンのトラックと位置（秒）から、全グループの状態を返す純関数 `stageAt(tracks, posSec)`。返り値は `{ parLight: Rgb[]; panelFx: Rgb[]; starLed: Rgb[]; movingLed: MovingState[] }`。照明タブ・タイムラインのプレビュー・出力画面で同じものを使う。
- DMX（`lighting/engine.ts` の `composeFrame`）は、`parLight` レーンのトラックだけを使う。器具の遅延・フェードの扱いは変えない。
- `frontend/src/stage/draw.ts`：canvas に描く関数を置き、出力画面とタイムラインのプレビューで共用する。見た目を 1 か所で決めるため。
  - `drawLyricScreen(ctx, side, video, lights, brightness)`：黒で塗り、帯に横長の映像の左半分または右半分を `brightness` で描き、その上にパネルFX・スターLEDを描く。
    - パネルFX：色の四角を 100% で塗り、`shadowBlur` で周りに色を滲ませる。
    - スターLED：小さな点＋放射状のグラデーションで薄く滲ませる。
  - `drawMotionScreen(ctx, video, moving)`：映像を描き、`moving` があれば上端の 4 台から光の円錐と床の楕円を加算合成（`globalCompositeOperation = "lighter"`）で描く。
  - 映像の状態は `{ kind: "none" }`（指定なし・読み込めない）、`{ kind: "outside" }`（オフセットで動画の範囲外）、`{ kind: "frame", video }` の 3 つで渡す。
    - `none`：黒地に「NO VIDEO」と出す。エラーにはしない。プレビューでだけ起きる（本番は動画が選ばれていないと再生を始めないため）。
    - `outside`：映像の部分は黒にして、照明だけ描く。

## 映像出力の変更

- `frontend/src/playback/timeline.ts` の `PlanSong` と、`protocol.ts` の `OutputSong` に、`lightingUrl`・`lyricOffsetSec`・`motionOffsetSec` を足す。`OutputState` に `lyricBrightness` を足す。
- `frontend/src/output/player.ts`（リリックの出力）：
  - `<video>` は表示せず、毎フレーム canvas に `drawLyricScreen` で描く。左右どちらの半分を使うかは役割（`lyricA` / `lyricB`）で決める。曲間のフェード用の `cover`・クロスフェード用の `hold` は今の仕組みのまま canvas の上に重ねる（`hold` も帯に合わせて切り出して描く）。
  - 照明の演出データは、`lightingUrl` から読み込んで `compileLanes` し、URL ごとに使い回す（`engine.ts` の `loadTracks` と同じ考え方）。照明の時刻は、その出力の位置（`posAt`、映像の補正を含む）から曲の先頭を引いたもの。
  - 開始前・終了後の画像、同期確認の点滅のときは、照明を描かない。
  - 操作画面のプレビュー（`previewLyric`）は、横長の映像を照明なしでそのまま出す。
- モデルビデオの出力（`motion`）には、ムービングLEDを描かない（本番は Blender で映像に入れるため）。
### 開始オフセットと動画の範囲

開始オフセットは「動画の位置 = 曲の位置 + オフセット」とする。動画の頭に曲より前の部分がある素材を、切らずに使えるようにするため（その場合はプラス）。

- 曲の長さ（どこで次の曲に切り替わるか）は今のまま音源の尺で決める。動画の尺は曲の長さに影響しない。
- `localAt` は今「曲の位置を曲の尺で制限」しているが、これを「曲の位置 + オフセット」を返す形にし、範囲の判断は呼び出し側で行う。動画の尺は `<video>` の `duration` を使う（読み込む前は判断しない）。
- 動画の位置が 0 より前（オフセットがマイナスで、曲の頭の部分）：動画を 0 秒目で止めて黒を出す。位置が 0 になる時刻に再生を始める（今の「音声が鳴り出す前は曲の頭で待つ」処理と同じ考え方で、待つ時間にオフセットを足す）。
- 動画の終わり以降（動画が曲より短い、またはオフセットで先に終わる）：動画を止めて黒を出す。曲が終わるまで次の曲には切り替えない。
- 範囲外の間は、ずれの補正（`onFrame` の `correct`）とずれの集計をしない。
- 範囲外でも、リリックの画面のパネルFX・スターLEDは描く（照明は曲の位置で決まり、動画とは関係ないため）。
- タイムラインと映像タブのプレビューでも同じ規則にする（範囲外は黒＝`outside`）。
- 今ある「モデルビデオの尺が曲の尺と違う」警告は、オフセットを足した後の尺で判断する（動画の尺 − オフセットと曲の尺を比べる）。

## リリックビデオの書き出し

- `frontend/src/shared/presets.ts` の `ASPECTS` は `"64:9"`（ライブ 2 画面、3840×540）と `"16:9"` の 2 つにする。解像度は 540 / 720 / 1080p。既定は 64:9・540p。
- 文字の大きさは、曲で一番長いフレーズが範囲に収まる最大の大きさにする（サビは倍率ぶんを見込む）。
- 64:9 は左右の画面に分けて置く。歌詞は行（縦書きは列、散らばりは単語）を左右に振り分け、1 行だけのときは単語の切れ目で割る。背景の模様は画面ごとに描いて、画面の範囲で切る。衝撃波は境目をまたぐので使わず、横方向の揺れも止める。

## タブの整理

曲ページのタブを、一般 / 歌詞 / 映像 / 照明 の 4 つにし、歌詞と映像はサブタブを持つ。

| タブ | サブタブ（URL の id） |
| --- | --- |
| 一般 | なし（`general`） |
| 歌詞 | 歌詞取り込み（`lyrics`）・歌詞タップ（`annotate`）・歌詞タイミング補正（`check`） |
| 映像 | リリックビデオ書き出し（`video`）・リリックビデオ（`lyricVideo`）・モデルビデオ（`motionVideo`） |
| 照明 | なし（`lighting`） |

- URL は今と同じく `/lives/:liveId/songs/:songId/:page` の 1 段にする。`frontend/src/editor/Editor.tsx` で、ページ id の一覧（`EDITOR_TABS`）とは別に「どのタブに属するか」の対応を持ち、上の段のタブと下の段のサブタブを出し分ける。ルーティングを変えずに済むため。
- 開けない条件（歌詞がない・タップがない・確定値がない）は、今のページごとの条件をそのまま使う。リリックビデオ・モデルビデオは音源があれば開ける。
- 「次にやること」の文言（`blocked`）も新しいページ名に合わせる（例:「歌詞タップを 1 件以上打つと開けます」）。

## リリックビデオ・モデルビデオのタブ

`frontend/src/video/VersionTab.tsx` を 2 つのタブで共用する（`kind: "lyric" | "motion"`）。

- **本番で使うバージョン**：バージョンの一覧（最新・各バージョン・未選択）から選ぶ。選ぶと、ライブのセットリストのうちこの曲の `SetlistItem` を書き換えて保存する。
- **取り込み**：動画ファイルを選んで新しいバージョンとして登録する。
  - モデルビデオは今の `POST .../versions/motion` を使い、「照明入り（Blender でムービングLEDを焼き込んだもの）」のチェックを一緒に送って `MotionVersion.lit` に保存する。バージョンの一覧では照明入りかどうかを名前の横に出す。
  - リリックビデオ用に `POST .../versions/lyric/import` を足す。外部の動画は歌詞から作ったものではないので、`LyricVersion` に `source: "export" | "import"` を足し、`sceneHash`・`signature` は書き出したものだけが持つ。歌詞とのずれの警告（`versions/status.ts` の `lyricMismatches`）は、取り込んだものでは出さない。3840×540 以外の大きさは登録はできるが、画面で警告する。
- **プレビュー**：曲の音源（`audioRef`）に合わせて動画を再生する。照明は描かない。リリックビデオは左右の 2 画面を並べて（`drawLyricScreen` に照明なしで）見せる。
- **開始オフセット**：ミリ秒で入力する（`CommitNumber`）。保存先は `SetlistItem` に足す `lyricOffsetMs` / `motionOffsetMs`（既定 0）。server のライブ読み込み（`backend/server/src/lives.ts`）で、無い項目は 0 で埋める。
- 今セットリストの行に出している警告（歌詞・音源とのずれ、モデルビデオの尺の違い）は、このタブに移す。
- 照明の演出データの「本番で使うバージョン」は、照明タブのバージョン欄で選ぶ（保存先は `lightingVersionId`）。
- セットリスト画面（`frontend/src/setlist/SetlistPanel.tsx`）からバージョンの 3 列を消し、`frontend/src/versions/VersionCells.tsx` は使われなくなる部分を削除する（`useSongs` などで残るものは曲ページ側へ移す）。

## 照明タブ

左にライトのプレビュー、右にエディターを置く。

### プレビュー（左）

上から次の順に並べる。

- **LEDパーライト**は、今の `OutputMonitor` と同じく、実際に器具へ送っている色（`lighting.currentColors()`）を出す。器具の遅延・フェード・使っている台数が反映され、照明が光らないときに計算の側か送信・配線の側かを切り分けられるため。出力が閉じているときは今と同じ案内を出す。
- **パネルFX・スターLED・ムービングLED**は、送る先が DMX ではないので、編集中の演出データを音源の再生位置で計算した色・向きを出す（DMX の出力が閉じていても出る）。

```
[M1][M2][M3][M4]          ← ムービングLED（各 36px の canvas。台の向きと光を簡単に描く）

LEDパーライト  ■■■■■■■■
パネルFX
  ▬▬▬▬ | ▬▬▬▬
  [ 左 ] | [ 右 ]          ← 左右の画面と帯の位置関係のとおりに並べる
  ▬▬▬▬ | ▬▬▬▬
スターLED  ■
```

- 小さな四角は、`OutputMonitor.tsx` の四角（18px、角丸、ツールチップに RGB）を `lighting/Swatch.tsx` に切り出し、パネルFX・スターLEDでも使う。LEDパーライトの行は `OutputMonitor` そのもの（ラベルを「LEDパーライト」に変える）を置く。ライブの照明プロファイルの `OutputMonitor` も同じラベルになる。
- 今の丸いランプ（`LightEmulator.tsx`）は、送っている色と別の色を見せて紛らわしいので削除する。エディター側にある `OutputMonitor` も、プレビューに移すので削除する。
- スターLEDは、全体で 1 色の四角を 1 つだけ出す。
- パネルFX・スターLED・ムービングLEDの毎フレームの更新は、今の `LightEmulator` と同じく requestAnimationFrame で直接スタイル（canvas は描画）を書き換え、React の再描画を通さない。

### エディター（右）

今の構成（出力の状態、ブロックの動作、バージョン）を保ち、次を足す。送信中の色はプレビュー側の「LEDパーライト」に移る。

- タイムラインの照明の行を、LEDパーライト・パネルFX・スターLED・ムービングLED の 4 行にする（`LightingLane` をグループごとに出す）。行をクリックすると、そのグループが編集対象になり、右のブロックの設定はそのグループ用の項目を出す。
- `useLightingDraft` の `tool.brush` をグループごとに持つ。取り消し・やり直しは 4 レーンをまとめた単位で記録する。
- `editing.ts` のなぞる・動かす・伸ばす処理（`paintRange`・`moveBlock`・`resizeBlock`・`lightingBlocks` など）は、レーンの要素の型と比較関数を受け取る汎用の形にする。
- `EffectControls` に、スターLED用の絞り込み（光り方 4 種、色の付け方なし）と、ムービングLED用の項目（動かし方・pan・tilt・振れ幅）を足す。
- **Blender 用に書き出す**ボタンを置く（下の節）。

## Blender 向けの指示ファイル

照明タブの「ムービングLEDを Blender 用に書き出す」で JSON をダウンロードする。モデルビデオの本番のバージョンの fps・尺・開始オフセットに合わせて作るので、モデルビデオが選ばれていないときはボタンを押せなくする。照明入りのバージョンを選んでいても書き出せる（焼き込む前と後で fps・尺・オフセットは同じ前提）。

```json
{
  "format": "liveline-moving-led",
  "version": 1,
  "fps": 30,
  "frameCount": 7200,
  "beamAngle": 15,
  "fixtures": [
    { "id": "m1", "position": [-3, 0, 4], "frames": [[pan, tilt, r, g, b, intensity], "..."] }
  ]
}
```

- `frames[k]` はモデルビデオの k フレーム目。曲の位置は `k / fps − オフセット`。曲の位置が 0 より前か、曲の尺（音源の尺）以降のフレームは消灯（intensity 0）にする。
- `frameCount` はモデルビデオの尺 × fps（切り上げ）。
- `position`・pan・tilt・`beamAngle` の定義は「ステージ座標」の節のとおり。
- r・g・b は色だけ（0〜255、いちばん強い成分が 255。消灯は 0,0,0）、intensity は明るさだけ（0〜1）。明るさは intensity にだけ入っているので、Blender 側では「ライトの色 = r,g,b ÷ 255」「ライトの強さ = 基準の強さ × intensity」として、掛け合わせを二重にしない。
- 作る処理は純関数 `movingLedSheet(data, { fps, frameCount, offsetSec, songDurationSec })`（`frontend/src/lighting/moving.ts`）にし、vitest で確かめる。
- 受け取る側のエージェントへの説明（ステージ座標と Blender の座標の対応、pan・tilt から向きを求める式、色と強さの当て方、キャラクターと床に光が当たるようにしたいこと）を `docs/timeline-light/blender-moving-led.md` に書く。Blender 側のシーンの縮尺や灯体の高さは、相手の作業を見て詰め、`rig.ts` の位置を直す。

## タイムラインのプレビュー

- タイムラインのオプション（拍の線のチェックボックスの並び）に「プレビュー」を足す。
- オンのとき、タイムラインの左側に縦に 3 つ、リリックビデオ（左）・リリックビデオ（右）・モデルビデオの順に canvas を並べ、照明を入れた映像を描く（`draw.ts` の関数を使う）。
- **照明は編集中の内容を使う。** `useLightingDraft` の `data`（保存前・バージョン登録前の内容）から `compileLanes` したトラックを使い、なぞった結果がすぐ映る。本番で選んでいる照明のバージョンは使わない。編集結果を確かめるための表示なので。
- ムービングLEDは、モデルビデオが照明入り（`lit`）のバージョンのときは描かない。
- 映像は隠した `<video>` を曲の音源に合わせて動かす（音源の再生・一時停止に合わせ、0.15 秒以上ずれたらシーク）。本番で使うバージョンと開始オフセットを使い、範囲外は「開始オフセットと動画の範囲」の規則で黒にする。
- バージョンが選ばれていない・読み込めないときは、黒地に「NO VIDEO」を出す。
- 本番で使うバージョンとオフセットは、曲ページで読み込む 1 つのフック（`useSongVideos(liveId, songId)`）から、映像タブとタイムラインの両方に渡す。

## 進め方

各段階の終わりに、型チェックとテストが通る状態にする。

1. **タブの整理**：サブタブと名前の変更（`Editor.tsx`）。
2. **映像のタブ**：`useSongVideos`、リリックビデオ・モデルビデオのタブ（選択・取り込み・プレビュー・オフセット）、リリックの取り込み API、モデルビデオの `lit`、`SetlistItem` のオフセットと出力画面の範囲外の扱い、セットリストの 3 列の削除。
3. **演出データ v3 と編集**：`rig.ts`、`LightingData` v3 と変換、server の検査、`compileLanes`、4 レーンの編集、照明タブの左右の構成とプレビュー。
4. **描画とタイムラインのプレビュー**：`stage.ts`・`draw.ts`、タイムラインの「プレビュー」。
5. **出力画面**：3840×540 の書き出し、出力画面の帯・明るさ・パネルFX・スターLEDの合成、照明プロファイルでの明るさの設定。
6. **ムービングLED**：光り方（`moving.ts`）、Blender 用の書き出しと説明の文書。

## 確かめ方

- `frontend` で `nr typecheck` と `nr test`、`backend/server` のテスト。
- テストを足すのは、壊れたときに気づきたい振る舞いだけにする。
  - v2 → v3 の変換（steps が LEDパーライトに入り、ほかが空になる）。
  - server の検査で、レーンの長さ違い・ムービングの項目の不正を弾く。
  - `movingAt` の sweep・circle の端の値と、色と強さの分け方（明るさ 0.5 で intensity 0.5・color は 255 基準、消灯で 0,0,0）。
  - `movingLedSheet` のオフセットと、曲の頭より前・曲の尺以降の消灯。
  - オフセットを足した動画の位置の範囲判断（0 より前・動画の終わり以降を範囲外にする）。
  - スターLEDの位置が毎回同じになること、配置の並び順（左の画面 → 右の画面）。
  - 汎用にした編集処理が、ムービングのレーンでもブロックを正しく分けること。
- 画面の見た目（光の滲み、出力画面の帯の位置）は、実装のあとに使う人が目で確かめる。

## あとで決めること

- スターLED・ムービングLEDの本格的な光り方。
- パネルFXの寸法・間隔、スターLEDの数（実物を見て `rig.ts` を直す）。
- Blender のシーンの縮尺と、ムービングLEDの実際の位置・高さ（受け取る側と詰めて `rig.ts` を直す）。
