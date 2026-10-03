#!/usr/bin/env bash
# ビルド済みフロントエンドを FastAPI から配信する。
set -euo pipefail
cd "$(dirname "$0")/.."

(cd frontend && nr build)
cd backend && uv run uvicorn --env-file ../.env textalive_backend.app:app --port 8000
