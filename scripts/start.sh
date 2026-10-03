#!/usr/bin/env bash
# ビルド済みフロントエンドを FastAPI から配信する。
set -euo pipefail
cd "$(dirname "$0")/.."

(cd frontend && nr build)
cd backend && uv run uvicorn textalive_backend.app:app --port 8000
