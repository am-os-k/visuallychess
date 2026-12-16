#!/bin/bash
# visuallychess: Stockfish evaluations for the Memorisation games (December 2026).
# Stockfish searches every position of the built-in games (positions.json, made in the cloud by
# tools/memo_evals.mjs on the app branch), so the app shows evals instantly while you step through a game.
# Run from anywhere:
#   curl -fsSL https://raw.githubusercontent.com/am-os-k/visuallychess/mac-scripts/tools/memo-evals/run.sh | bash
# Result: blind-tactics/work/memo-evals/memo-evals.json. Stop with Ctrl-C; running it again carries on.
set -e
cd ~/Documents/Claude/Projects/Chess/blind-tactics
mkdir -p work/memo-evals
B=https://raw.githubusercontent.com/am-os-k/visuallychess/mac-scripts/tools/memo-evals
curl -fsSL "$B/make_memo_evals.py" -o work/memo-evals/make_memo_evals.py
curl -fsSL "$B/positions.json" -o work/memo-evals/positions.json
PY=.venv/bin/python3
[ -x "$PY" ] || PY=python3
echo "Analysing the Memorisation games with Stockfish (progress below; the Mac stays awake until it's done)"
caffeinate -i "$PY" work/memo-evals/make_memo_evals.py work/memo-evals/positions.json work/memo-evals/memo-evals.json
echo "Done: work/memo-evals/memo-evals.json (shown in Finder now)"
open -R work/memo-evals/memo-evals.json
