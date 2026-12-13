"""visuallychess blind pools, step 2: download the Blind tactics games and build both app files.

Step 1 (blind_pick.py) wrote work/blind-tactics-candidates.csv and work/blind-runs-candidates.csv.
This script
  1. downloads the games of the Blind tactics picks that aren't downloaded yet (no analysis needed)
     into work/blind-games.jsonl. Resumable: run it again after an interruption;
  2. builds work/blind-tactics-app.json: full rows like puzzles-app.json (game info, opening, first
     moves). A pick whose game can't be used is replaced by a spare from the same rating band + phase;
  3. builds work/blind-runs-app.json: lean rows for Blind storm + streak (id, position, moves, rating,
     themes; no game info).
In both files the position is the one BEFORE the opponent's last move ("hidden" = that one move).
Run from the blind-tactics folder, with your Lichess token for the faster rate:
  LICHESS_TOKEN=... .venv/bin/python3 overnight/blind_pools.py
Option --offline: skip the download (builds with the games already there; for testing)."""
import collections
import csv
import gzip
import json
import os
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
os.chdir(ROOT)
import chess                                   # noqa: E402
import requests                                # noqa: E402
from pipeline.build import make_record         # noqa: E402
from pipeline.common import read_jsonl         # noqa: E402
from pipeline.config import DEFAULTS           # noqa: E402
from pipeline.fetch import fetch_batch         # noqa: E402

W = 'work'
GAMES = os.path.join(W, 'blind-games.jsonl')
OLD_GAMES = ('lichess-games.jsonl', 'opening-games.jsonl', 'games.jsonl')
FULL_FIELDS = ["id", "fen", "hidden", "solution", "color", "rating", "rd", "popularity", "plays",
               "themes", "opening", "eco", "game", "ply", "speed", "clock", "date",
               "blundererRating", "solverRating", "openingTags", "start", "openingOnly", "bookMin"]
RUNS_FIELDS = ["id", "fen", "hidden", "solution", "color", "rating", "themes"]
RULES = {"min_popularity": 90, "min_plays": 300, "max_rating_deviation": 90, "min_own_moves": 2,
         "no_theme": "equality", "phase_mix": "70/20/10 middlegame/endgame/opening",
         "pick": "random (fixed seed), never in puzzles-app.json, the two blind pools never overlap"}
OFFLINE = '--offline' in sys.argv


def load(name):
    with open(os.path.join(W, name), newline='', encoding='utf-8') as fh:
        return list(csv.DictReader(fh))


def size_txt(path):
    with open(path, 'rb') as fh:
        raw = fh.read()
    return '%.1f MB, %.1f MB compressed' % (len(raw) / 1e6, len(gzip.compress(raw, 6)) / 1e6)


bt = load('blind-tactics-candidates.csv')
runs = load('blind-runs-candidates.csv')
print(f'Picks: {len(bt):,} Blind tactics (incl. spares), {len(runs):,} storm + streak', flush=True)

# ---------------------------------------------------------------- 1. games --
need = {c['game'] for c in bt}
games = {}
t0 = time.time()
for name in OLD_GAMES + ('blind-games.jsonl',):
    path = os.path.join(W, name)
    if not os.path.exists(path):
        continue
    for g in read_jsonl(path):
        if g.get('id') in need and g['id'] not in games:
            games[g['id']] = g
todo = sorted(need - set(games))
print(f'{len(need):,} games needed, {len(need) - len(todo):,} already downloaded, {len(todo):,} to fetch '
      f'({time.time() - t0:.0f} s to check)'
      + ('' if os.environ.get('LICHESS_TOKEN') or OFFLINE else '; no LICHESS_TOKEN set, so a bit slower'),
      flush=True)
if todo and not OFFLINE:
    session, size = requests.Session(), DEFAULTS.get('fetch_batch', 300)
    start, done = time.time(), 0
    with open(GAMES, 'a', encoding='utf-8') as out:
        for i in range(0, len(todo), size):
            batch = todo[i:i + size]
            got = fetch_batch(session, batch, evals=False)
            for gid in batch:
                rec = got.get(gid, {'id': gid, 'missing': True})
                games[gid] = rec
                out.write(json.dumps(rec, separators=(',', ':')) + '\n')
            out.flush()
            done += len(batch)
            rate = done / max(1e-6, time.time() - start)
            print(f'  {done:,}/{len(todo):,} games  {rate:.0f}/s  ETA {(len(todo) - done) / rate / 60:.0f} min',
                  flush=True)
            time.sleep(1)  # one request at a time with a short pause, as in the pipeline


# ------------------------------------------------------- 2. Blind tactics --
def tactics_record(c):
    g = games.get(c['game'])
    if not g or g.get('missing') or g.get('variant', 'standard') != 'standard' or g.get('initialFen'):
        return None, 'game missing or not standard'
    try:
        p = make_record(c, g, 1)          # 1 = only the opponent's last move is "hidden"
    except Exception as exc:              # puzzle position not found in the game, bad move ...
        return None, type(exc).__name__
    if (len(p['hidden']) != 1 or chess.Board(p['fen']).board_fen() != c['fen'].split()[0]
            or p['blundererRating'] is None):
        return None, 'position or ratings do not match'
    return p, None


cells = collections.defaultdict(list)
for c in bt:
    cells[c['cell']].append(c)
puzzles, why, short = [], collections.Counter(), []
for cell, cs in cells.items():
    cs.sort(key=lambda c: int(c['rank']))
    want, got = sum(c['spare'] == '0' for c in cs), 0
    for c in cs:
        if got == want:
            break
        p, err = tactics_record(c)
        if err:
            why[err] += 1
            continue
        puzzles.append(p)
        got += 1
    if got < want:
        short.append(f'{cell}: {got}/{want}')
puzzles.sort(key=lambda p: (p['rating'], p['id']))
themes = sorted({t for p in puzzles for t in p['themes']})
openings = sorted({p['opening'] for p in puzzles})
tags = sorted({t for p in puzzles for t in p['openingTags']})
ti, oi, gi = ({t: i for i, t in enumerate(x)} for x in (themes, openings, tags))
rows = [[p['id'], p['fen'], ' '.join(p['hidden']), ' '.join(p['solution']), p['color'][0],
         p['rating'], p['rd'], p['popularity'], p['plays'], [ti[t] for t in p['themes']],
         oi[p['opening']], p['eco'], p['game'], p['ply'], p['speed'], p['clock'], p['date'],
         p['blundererRating'], p['solverRating'], [gi[t] for t in p['openingTags']],
         ' '.join(p['start']), 0, None] for p in puzzles]
stamp = time.strftime('%Y-%m-%dT%H:%MZ', time.gmtime())
src = 'Lichess puzzle database (database.lichess.org, CC0) and Lichess game API'
out = {'version': 2, 'kind': 'blind-tactics', 'generated': stamp, 'source': src, 'settings': RULES,
       'count': len(rows), 'fields': FULL_FIELDS, 'themes': themes, 'openings': openings, 'tags': tags,
       'rows': rows}
path = os.path.join(W, 'blind-tactics-app.json')
with open(path, 'w', encoding='utf-8') as fh:
    json.dump(out, fh, ensure_ascii=False, separators=(',', ':'))
print(f'\nBlind tactics: {len(rows):,} puzzles -> {path} ({size_txt(path)})')
print('  picks replaced by a spare: ' + (', '.join(f'{v:,} {k}' for k, v in why.most_common()) or 'none'))
if short:
    print(f'  SHORT in {len(short)} cells (not enough spares): ' + '; '.join(short[:12]) + (' ...' if len(short) > 12 else ''))

# ------------------------------------------------- 3. Blind storm + streak --
lean, bad = [], 0
for c in runs:
    try:
        board = chess.Board(c['fen'])
        ucis = c['moves'].split()
        setup = chess.Move.from_uci(ucis[0])
        hidden = board.san(setup)
        board.push(setup)
        color = 'w' if board.turn == chess.WHITE else 'b'
        sol = []
        for u in ucis[1:]:
            m = chess.Move.from_uci(u)
            if m not in board.legal_moves:
                raise ValueError('illegal move')
            sol.append(board.san(m))
            board.push(m)
    except Exception:
        bad += 1
        continue
    lean.append((int(c['rating']), c['id'], c['fen'], hidden, ' '.join(sol), color, c['themes'].split()))
lean.sort()
rthemes = sorted({t for x in lean for t in x[6]})
rti = {t: i for i, t in enumerate(rthemes)}
rrows = [[pid, fen, hid, sol, col, r, [rti[t] for t in th]] for r, pid, fen, hid, sol, col, th in lean]
out = {'version': 2, 'kind': 'blind-runs', 'generated': stamp, 'source': 'Lichess puzzle database '
       '(database.lichess.org, CC0)', 'settings': RULES, 'count': len(rrows), 'fields': RUNS_FIELDS,
       'themes': rthemes, 'rows': rrows}
path = os.path.join(W, 'blind-runs-app.json')
with open(path, 'w', encoding='utf-8') as fh:
    json.dump(out, fh, ensure_ascii=False, separators=(',', ':'))
print(f'Blind storm + streak: {len(rrows):,} puzzles -> {path} ({size_txt(path)})'
      + (f'; {bad} skipped (bad moves)' if bad else ''))
print('\nDone. Tell Claude it finished (or paste the last lines if something looks wrong).')
