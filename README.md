# textalive

TextAlive の歌詞タイミングをローカル音源に合わせて編集し、リリック映像を作るローカル Web アプリ。計画は [docs/PLAN.md](docs/PLAN.md)。

## セットアップ

- Node.js、uv、FFmpeg（`ffprobe` を含む）が必要
- `cd frontend && ni`
- `cd backend && uv sync`

## 起動

- 開発: `scripts/dev.sh`（Vite は http://localhost:5173）
- ビルド済みを配信: `scripts/start.sh`（http://localhost:8000）

プロジェクトは `backend/workspace/` に保存される。場所は環境変数 `TEXTALIVE_WORKSPACE` で変えられる。

## テスト

- `cd backend && uv run pytest`
- `cd frontend && nr test && nr typecheck`

## 歌詞の取り込みと整列

1. `.env.example` を `.env` にコピーし、`TEXTALIVE_TOKEN` に TextAlive の開発者トークンを書く（バックエンドだけが読む。プロジェクトデータには入らない）
2. プロジェクトを作り、音源を選ぶ
3. 曲の URL（`textalive.jp/songs/…` か `piapro.jp/t/…`）で取り込む。保存済みの JSON ファイルからも取り込める
4. TextAlive の時刻とローカル音源の時刻がずれているときは、オフセット(ms)と伸縮率(%)で合わせる。▶ で聴いて確かめる。取り込んだタイミングの原本は変わらず、確定値だけが動く
5. 歌でない行（クレジットなど）は、「歌」のチェックを外す

## タイミングの編集と歌詞ファイルの出力

1. タイムラインに、波形、サビ区間、フレーズ・単語・文字の 3 段が並ぶ。ブロックをドラッグすると移動、両端をドラッグすると伸縮する。単語やフレーズを動かすと中の文字も一緒に動く。隣の文字とは重ならない
2. Shift+クリックで連続した範囲を選んで、まとめて動かせる。選択した範囲の開始・終了は ms の数値でも直せる
3. 画面上部の再生バーで再生・一時停止（Space）、速度、元に戻す / やり直すを操作する。下のタブは「歌詞・整列」「出力」「正解付け」に分かれている。「選択範囲をリピート」、←/→（Shift でコマ送り）、ズームで、聴きながら合わせる
4. 「元に戻す」「やり直す」（Cmd+Z / Shift+Cmd+Z）はメモリ上だけで持つ。変更のたびに自動保存される
5. LRC、SRT、TextAlive 互換 JSON を出力できる。時刻はローカル音源の時刻

## 正解付け（AI 精度の評価用）

1. 歌詞を取り込んだプロジェクトで、起点・終了のフレーズを選び、「起点から再生」を押す
2. 歌い出しに合わせて Space で単語の開始を打つ。値は数値で直せる
3. 結果は `project.json` の `groundTruth`（ローカル音源のミリ秒）に保存される
