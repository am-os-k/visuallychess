#!/bin/bash
# visuallychess: endgame positions from every puzzle pool (December 2026).
# Stockfish finds the defender's best reply and the evaluation for each endgame puzzle's final
# position (candidates.json.gz, made in the cloud by tools/endgame_candidates.py on the app branch).
# Run from anywhere:
#   curl -fsSL https://raw.githubusercontent.com/am-os-k/visuallychess/mac-scripts/tools/endgames/run.sh | bash
# Result: blind-tactics/work/endgames/endgames-all.json. Stop with Ctrl-C; running it again carries on.
set -e
cd ~/Documents/Claude/Projects/Chess/blind-tactics
mkdir -p work/endgames
B=https://raw.githubusercontent.com/am-os-k/visuallychess/mac-scripts/tools/endgames
curl -fsSL "$B/make_endgames.py" -o work/endgames/make_endgames.py
curl -fsSL "$B/candidates.json.gz" -o work/endgames/candidates.json.gz
PY=.venv/bin/python3
[ -x "$PY" ] || PY=python3
echo "Analysing endgame positions with Stockfish (progress below; the Mac stays awake until it's done)"
caffeinate -i "$PY" work/endgames/make_endgames.py work/endgames/candidates.json.gz work/endgames/endgames-all.json
echo "Done: work/endgames/endgames-all.json"
