#!/usr/bin/env bash
# FastAPI と Vite dev server を同時に起動する。Ctrl+C で両方止める。
set -euo pipefail
cd "$(dirname "$0")/.."

trap 'kill 0' EXIT
(cd backend && uv run uvicorn --env-file ../.env textalive_backend.app:app --reload --port 8000) &
(cd frontend && nr dev) &
wait
