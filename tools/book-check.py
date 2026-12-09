"""visuallychess: opening book check for 5- and 6-ply games (reads only, changes nothing).

Uses the pipeline's own book code (pipeline/book.py, work/explorer.jsonl cache; no lookups) to
compute every opening puzzle's bookMin twice: with the blunder inside the window and without it.
Comparing both with the values in the app shows how they were made; if the blunder was inside,
it prints the corrected values for 5- and 6-ply games (BOOKFIX line + overnight/book-fix.json).
Run from the blind-tactics folder: .venv/bin/python3 overnight/book-check.py"""
import json, os, sys, traceback

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
os.chdir(ROOT)
from pipeline import book as B          # noqa: E402
from pipeline.config import DEFAULTS     # noqa: E402

cfg = dict(DEFAULTS)
print('Pipeline settings:', ', '.join('%s=%s' % (k, cfg[k]) for k in sorted(cfg) if k.startswith('book')))
d = json.load(open(os.path.join('work', 'puzzles-app.json')))
f = {k: i for i, k in enumerate(d['fields'])}
op = [r for r in d['rows'] if (r[f['openingOnly']] or 0) > 0 and 5 <= r[f['ply']] <= 20]
book = B.Book('work', cfg)


def start(r):
    s = r[f['start']]
    return s.split() if isinstance(s, str) else list(s)


def bm(r, incl):
    try:
        return B.rarest(book, start(r), dict(cfg, book_include_blunder=incl))[0]
    except Exception:
        traceback.print_exc(limit=2)
        sys.exit('Stopped: the pipeline book code did not take these arguments (tell Claude).')


groups = {'5-6 plies': [r for r in op if r[f['ply']] <= 6], '7-20 plies': [r for r in op if r[f['ply']] >= 7]}
res = {}
for name, rows in groups.items():
    w = [bm(r, True) for r in rows]
    wo = [bm(r, False) for r in rows]
    stored = [r[f['bookMin']] for r in rows]
    res[name] = (rows, w, wo, stored)
    print('%s (%d puzzles): app values = window WITH the blunder for %d, WITHOUT it for %d' % (
        name, len(rows), sum(a == s for a, s in zip(w, stored)), sum(a == s for a, s in zip(wo, stored))))

rows, w, wo, stored = res['5-6 plies']
with_ok, without_ok = sum(a == s for a, s in zip(w, stored)), sum(a == s for a, s in zip(wo, stored))
if max(with_ok, without_ok) < 0.9 * len(rows):
    print('\nResult: unclear (neither way reproduces most app values). Tell Claude.')
    for r, a, b, s in list(zip(rows, w, wo, stored))[:10]:
        print('  %s app %s, with %s, without %s  %s' % (r[f['id']], s, a, b, r[f['start']]))
    sys.exit(0)
if without_ok >= with_ok:
    print('\nResult: the app values already leave the blunder out. Nothing to fix.')
    sys.exit(0)


def ge(vals, t):
    return sum(1 for v in vals if v is not None and v >= t)


print('\nResult: the blunder was inside the window for 5- and 6-ply games. Corrected values:')
print('  (book filter Off / 0.5% / 1% / 2%)')
for L in (5, 6):
    old = [s for r, s in zip(rows, stored) if r[f['ply']] == L]
    new = [v for r, v in zip(rows, wo) if r[f['ply']] == L]
    print('  %d plies  now %3d / %3d / %3d / %3d   fixed %3d / %3d / %3d / %3d' % (
        L, len(old), ge(old, 50), ge(old, 100), ge(old, 200), len(new), ge(new, 50), ge(new, 100), ge(new, 200)))
unknown = sum(v is None for v in wo)
if unknown:
    print('  not in the explorer cache: %d (they keep their current value)' % unknown)
gain = [(r, s, v) for r, s, v in zip(rows, stored, wo) if v is not None and s is not None and s < 100 <= v]
print('New at the default 1%%: %d, for example:' % len(gain))
for r, s, v in gain[:10]:
    print('  %s  %.2f%% -> %.2f%%  %s' % (r[f['id']], s / 100, v / 100, r[f['start']]))
fix = {r[f['id']]: v for r, v in zip(rows, wo) if v is not None}
os.makedirs('overnight', exist_ok=True)
json.dump(fix, open(os.path.join('overnight', 'book-fix.json'), 'w'), separators=(',', ':'))
print('\nBOOKFIX ' + json.dumps(fix, separators=(',', ':')))
