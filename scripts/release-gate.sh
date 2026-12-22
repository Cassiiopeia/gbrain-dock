#!/usr/bin/env bash
# Runs release-gate.py on each given executable with its own Python packages (the runners have Chrome installed).
set -euo pipefail
VENV="${RUNNER_TEMP:-/tmp}/gbrain-dock-gate-venv"
PYTHON="$(command -v python3 || command -v python)"
"$PYTHON" -m venv "$VENV"
if [ -x "$VENV/Scripts/python.exe" ]; then PYTHON="$VENV/Scripts/python.exe"; else PYTHON="$VENV/bin/python"; fi
"$PYTHON" -m pip install --quiet "playwright==${PLAYWRIGHT_VERSION:?}"
for EXECUTABLE in "$@"; do "$PYTHON" "$(dirname "$0")/release-gate.py" "$EXECUTABLE"; done
