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
- `cd frontend && nr typecheck`

## 正解付け（AI 精度の評価用）

1. プロジェクトを作り、音源を選ぶ
2. TextAlive の JSON（`exportJsonDataEntry()` の出力）を読み込む
3. 起点・終了のフレーズを選び、「起点から再生」を押す
4. 歌い出しに合わせて Space で単語の開始を打つ。値は数値で直せる
5. 結果は `project.json` の `groundTruth`（ローカル音源のミリ秒）に保存される
