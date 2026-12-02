#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
if ! command -v python3 >/dev/null 2>&1; then
  echo "Python 3.10+ is required. Install Python and run this script again."
  exit 1
fi
if [ ! -d .venv ]; then python3 -m venv .venv; fi
. .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
echo "Open http://127.0.0.1:8000 in your browser. Press Ctrl+C to stop."
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
