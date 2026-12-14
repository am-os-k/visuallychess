"""Endgame positions still to analyse: every endgame puzzle in the app's puzzle pools (December 2026).

The endgame trainer starts from a puzzle's final position (after the solver's last move and the
defender's best reply) in the puzzle batches a device has, so any endgame puzzle of any pool can be
used, played or not: the solution is behind you, nothing is spoilt. Stockfish's reply and evaluation
come from a small note per batch (tools/endgame_notes.mjs). This lists the puzzles not analysed yet,
for tools/make_endgames.py:

    python3 tools/endgame_candidates.py out.json.gz      (run from the repository root)

It reads every part in puzzles/ (main pools, Blind tactics, Blind storm/streak: also the parts a
device hasn't downloaded) and leaves out puzzles that end in mate (nothing left to convert) and the
ones endgames/analysis.json already has (kept, or checked and left out as not winning; before the
first run: the ones in public/endgames.json, the first list).

Rows: [puzzle id, final position (FEN, the defender to move), '', rating, themes] (the empty field
is the moves to play first: none, the position is already the final one).
"""
import glob, gzip, json, os, sys

import chess


def done_ids():
    """Puzzles Stockfish has looked at: endgames/analysis.json (tools/endgame_notes.mjs), kept or left out."""
    path = os.path.join('endgames', 'analysis.json')
    if not os.path.exists(path):      # before the first run: the first list (public/endgames.json)
        old = os.path.join('public', 'endgames.json')
        return {r[4] for r in json.load(open(old))['rows']} if os.path.exists(old) else set()
    a = json.load(open(path))
    return {r[0] for r in a['rows']} | set(a['skipped'])


def main():
    out = sys.argv[1]
    done = done_ids()
    rows, seen, mates, over = [], set(), 0, 0
    for f in sorted(glob.glob(os.path.join('puzzles', '*-*.json'))):
        d = json.load(open(f))
        fi = {k: i for i, k in enumerate(d['fields'])}
        for r in d['rows']:
            pid = r[fi['id']]
            if pid in seen or pid in done:
                continue
            themes = [d['themes'][k] for k in r[fi['themes']]]
            if 'endgame' not in themes:
                continue
            seen.add(pid)
            if any('mate' in t.lower() for t in themes):
                mates += 1
                continue
            b = chess.Board(r[fi['fen']])
            for san in (r[fi['hidden']] or '').split() + r[fi['solution']].split():
                b.push_san(san)
            if b.is_game_over():      # a few lean rows (storm/streak) have no mate tag but end in mate
                over += 1
                continue
            rows.append([pid, b.fen(), '', r[fi['rating']], ' '.join(themes)])
    rows.sort(key=lambda x: x[0])
    with gzip.open(out, 'wt') if out.endswith('.gz') else open(out, 'w') as fh:
        json.dump({'v': 1, 'rows': rows}, fh, separators=(',', ':'))
    print(f'{len(rows)} endgame positions to analyse ({mates} mating puzzles and {over} that end in mate left out; '
          f'{len(done)} already done) -> {out}')


if __name__ == '__main__':
    main()
