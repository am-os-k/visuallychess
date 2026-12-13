"""visuallychess blind pools, step 1: pick the puzzles (reads the Lichess puzzle CSV; no network).
Writes work/blind-runs-candidates.csv (Blind storm + streak) and work/blind-tactics-candidates.csv
(Blind tactics), plus work/blind-pools-report.txt. Rules (plan of 2026-12-13): popularity >= 90,
plays >= 300, rating deviation <= 90, >= 2 own moves, no 'equality', not in the app's puzzle file,
phase 70/20/10 middlegame/endgame/opening, random pick (fixed seed), the two pools never overlap.
Storm/streak: Lichess's rating steps, longest puzzle per step, natural length mix within it."""
import csv, io, json, os, re, subprocess, sys, time, hashlib, heapq, collections
ROOT = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/mnt/blind-tactics')
W = os.path.join(ROOT, 'work')
SEED = 'visuallychess-blind-2026-12-13'
PH = ('middlegame', 'endgame', 'opening'); SHARE = (0.7, 0.2, 0.1)
RUNS = [((1000, 1100), 2, 6000), ((1100, 1200), 3, 6000), ((1270, 1340), 4, 5000), ((1410, 1480), 4, 5000),
        ((1550, 1620), 4, 4000), ((1690, 1760), 4, 4000), ((1830, 2000), 4, 4000), ((2000, 2100), 4, 3000),
        ((2100, 2200), 5, 3000), ((2200, 2350), 5, 2500), ((2350, 2500), 5, 2500), ((2500, 2650), 5, 1500),
        ((2650, 2800), 5, 1500)]
ALL = 10 ** 6
BT = {400: ALL, 500: 1000, 600: 1500, 700: 1500, 2600: 2000, 2700: ALL, 2800: ALL, 2900: ALL}
BT.update({b: 2500 for b in range(800, 2600, 100)})
SPARE = 0.03   # Blind tactics: extra puzzles in case a game can't be downloaded
FIELDS = ['id', 'game', 'fen', 'moves', 'rating', 'rd', 'popularity', 'plays', 'themes', 'opening_tags']
t0 = time.time()
app = {r[0] for r in json.load(open(os.path.join(W, 'puzzles-app.json')))['rows']}
key = lambda pid: int.from_bytes(hashlib.md5((SEED + pid).encode()).digest()[:8], 'big')
gx = re.compile(r'lichess\.org/(?:game/)?(\w{8})')

def rows():
    p = subprocess.Popen(['zstdcat', os.path.join(ROOT, 'lichess_db_puzzle.csv.zst')], stdout=subprocess.PIPE)
    rd = csv.reader(io.TextIOWrapper(p.stdout, encoding='utf-8', newline='')); next(rd)
    for row in rd:
        pid, fen, moves, rating, dev, pop, plays, themes, url, tags = row[:10]
        if int(pop) < 90 or int(plays) < 300 or int(dev) > 90 or pid in app: continue
        n = len(moves.split()) // 2
        th = themes.split()
        if n < 2 or 'equality' in th: continue
        ph = next((x for x in PH if x in th), None)
        m = gx.search(url)
        if not ph or not m: continue
        yield int(rating), n, ph, (pid, m.group(1), fen, moves, rating, dev, pop, plays, themes, tags)

def push(h, k, item, cap):
    heapq.heappush(h, (-k, item))
    if len(h) > cap: heapq.heappop(h)

def split(total, weights):
    """Largest-remainder rounding of total by weights."""
    s = sum(weights) or 1
    raw = [total * w / s for w in weights]; out = [int(x) for x in raw]
    for i in sorted(range(len(raw)), key=lambda i: out[i] - raw[i])[:total - sum(out)]: out[i] += 1
    return out

def take(avail, want):
    """Per phase: want[i] from avail[i]; shortfalls filled in order middlegame, endgame, opening."""
    got = [min(w, a) for w, a in zip(want, avail)]
    left = sum(want) - sum(got)
    for i in range(3):
        add = min(left, avail[i] - got[i]); got[i] += add; left -= add
    return got

# ---- pass 1: Blind storm + streak
step_of = lambda r: next((i for i, ((lo, hi), _c, _n) in enumerate(RUNS) if lo <= r <= hi), None)
lens = collections.defaultdict(collections.Counter); H = collections.defaultdict(list)
for r, n, ph, rec in rows():
    s = step_of(r)
    if s is None or n > RUNS[s][1]: continue
    lens[s][n] += 1
    push(H[(s, n, ph)], key(rec[0]), rec, RUNS[s][2])
print('pass 1 done %.0fs' % (time.time() - t0), flush=True)
runs, rep = [], ['BLIND STORM + STREAK', 'step       longest  size   2/3/4/5 moves              middlegame/endgame/opening']
for s, ((lo, hi), cap, size) in enumerate(RUNS):
    L = list(range(2, cap + 1)); nl = split(size, [lens[s][x] for x in L]); tot = [0, 0, 0]
    for x, want_n in zip(L, nl):
        cells = [sorted(H[(s, x, ph)], key=lambda t: -t[0]) for ph in PH]
        got = take([len(c) for c in cells], split(want_n, SHARE))
        for i, c in enumerate(cells):
            for rank, (_k, rec) in enumerate(c[:got[i]]):
                runs.append(rec + ('runs', '%d-%d/%d/%s' % (lo, hi, x, PH[i]), rank, 0))
            tot[i] += got[i]
    rep.append('%4d-%4d   %d        %5d  %-26s %s' % (lo, hi, cap, sum(tot), ' / '.join(map(str, nl)), ' / '.join(map(str, tot))))
H.clear()
used = {r[0] for r in runs}
# ---- pass 2: Blind tactics (per 100 points, never a storm/streak puzzle)
band = lambda r: min(max(400, r // 100 * 100), 2900)
H2 = collections.defaultdict(list)
for r, n, ph, rec in rows():
    if r >= 3000 or rec[0] in used: continue
    b = band(r); T = BT[b]
    push(H2[(b, ph)], key(rec[0]), rec, T if T == ALL else int(T * (1 + SPARE)) + 10)
print('pass 2 done %.0fs' % (time.time() - t0), flush=True)
bt = []; rep += ['', 'BLIND TACTICS', 'band    target  picked  middlegame/endgame/opening   spares']
for b in sorted(BT):
    cells = [sorted(H2[(b, ph)], key=lambda t: -t[0]) for ph in PH]
    avail = [len(c) for c in cells]
    T = sum(avail) if BT[b] == ALL else BT[b]
    got = take(avail, split(T, SHARE)); sp = 0
    for i, c in enumerate(cells):
        extra = 0 if BT[b] == ALL else min(len(c) - got[i], -(-got[i] * 3 // 100))
        for rank, (_k, rec) in enumerate(c[:got[i] + extra]):
            bt.append(rec + ('tactics', '%d/%s' % (b, PH[i]), rank, int(rank >= got[i])))
        sp += extra
    rep.append('%4d+  %7s  %6d  %s   %d' % (b, 'all' if BT[b] == ALL else BT[b], sum(got), ' / '.join(map(str, got)), sp))
def summary(name, recs):
    main = [r for r in recs if not r[-1]]; c = collections.Counter(r[-3].split('/')[-1] for r in main)
    return '%s: %d puzzles (+%d spares), middlegame %.1f%%, endgame %.1f%%, opening %.1f%%' % (
        name, len(main), len(recs) - len(main), *(100 * c[p] / max(1, len(main)) for p in PH))
rep += ['', summary('Blind storm + streak', runs), summary('Blind tactics', bt),
        'overlap between pools: %d, with the app file: 0 (excluded)' % len({r[0] for r in runs} & {r[0] for r in bt})]
for name, recs in (('blind-runs-candidates.csv', runs), ('blind-tactics-candidates.csv', bt)):
    with open(os.path.join(W, name), 'w', newline='', encoding='utf-8') as fh:
        w = csv.writer(fh); w.writerow(FIELDS + ['pool', 'cell', 'rank', 'spare']); w.writerows(recs)
open(os.path.join(W, 'blind-pools-report.txt'), 'w').write('\n'.join(rep) + '\n')
print('\n'.join(rep)); print('done %.0fs' % (time.time() - t0))
