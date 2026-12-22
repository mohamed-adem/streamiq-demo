#!/bin/bash
set -eu
cd "$(dirname "$0")"
if ! command -v node >/dev/null && [ -s "$HOME/.nvm/nvm.sh" ]; then
  set +u
  source "$HOME/.nvm/nvm.sh"
  set -u
fi
if curl -fsS http://127.0.0.1:3460/api/team >/dev/null 2>&1; then
  echo 'StreamIQ is running at http://127.0.0.1:3460'
  exit 0
fi
if [ ! -x .venv/bin/python ]; then
  uv venv --python 3.12
fi
uv pip install --python .venv/bin/python -r backend/requirements.txt
if [ ! -d frontend/node_modules ]; then (cd frontend && npm ci); fi
if [ ! -f frontend/.next/BUILD_ID ]; then (cd frontend && npm run build); fi
.venv/bin/python -m uvicorn main:app --app-dir backend --host 127.0.0.1 --port 8460 &
api=$!
trap 'kill "$api" 2>/dev/null || true' EXIT
for attempt in {1..60}; do
  if ! kill -0 "$api" 2>/dev/null; then
    echo "Could not start StreamIQ. Check the settings and port 8460."
    exit 1
  fi
  if curl --silent --fail http://127.0.0.1:8460/api/team >/dev/null; then break; fi
  if [ "$attempt" -eq 60 ]; then echo "API did not start in time."; exit 1; fi
  sleep 0.5
done
echo "Open http://127.0.0.1:3460 in your browser. Press Ctrl+C to stop."
cd frontend
./node_modules/.bin/next start --hostname 127.0.0.1 --port 3460
