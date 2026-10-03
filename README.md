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

## 正解付け（AI 精度の評価用）

1. 歌詞を取り込んだプロジェクトで、起点・終了のフレーズを選び、「起点から再生」を押す
2. 歌い出しに合わせて Space で単語の開始を打つ。値は数値で直せる
3. 結果は `project.json` の `groundTruth`（ローカル音源のミリ秒）に保存される
