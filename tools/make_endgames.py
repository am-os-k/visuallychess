"""Winning endgame positions for the blindfold conversion trainer.

Source: the final positions of popular Lichess endgame puzzles (CC0). After the
solver's last move the opponent is to move; Stockfish plays the opponent's best
reply, and the position after it (solver to move, reply highlighted) is stored
with the solver's evaluation, so the app can filter by advantage.

    python3 tools/make_endgames.py lichess_db_puzzle.csv.zst out.json [--per-band 130] [--nodes 400000]

Rows: [fen, lastmove uci, eval cp (solver's view) or null, mate in N (solver mates) or null,
       puzzle id, puzzle rating, endgame-type index, piece count]
"""
import argparse, csv, heapq, io, json, multiprocessing as mp, os, random, sys, time

import chess, chess.engine, zstandard

TYPES = ['pawnEndgame', 'rookEndgame', 'bishopEndgame', 'knightEndgame', 'queenEndgame', 'queenRookEndgame']


def rows(path):
    raw = open(path, 'rb')
    stream = zstandard.ZstdDecompressor().stream_reader(raw) if path.endswith('.zst') else raw
    yield from csv.DictReader(io.TextIOWrapper(stream, encoding='utf-8'))


def select(path, per_band, min_pop, min_plays, max_rd):
    bands = {}
    n = 0
    for r in rows(path):
        themes = r['Themes'].split()
        if 'endgame' not in themes or any('mate' in t.lower() for t in themes):
            continue
        if int(r['Popularity']) < min_pop or int(r['NbPlays']) < min_plays or int(r['RatingDeviation']) > max_rd:
            continue
        n += 1
        b = int(r['Rating']) // 100
        key = (int(r['Popularity']), int(r['NbPlays']), r['PuzzleId'])
        h = bands.setdefault(b, [])
        item = (key, r['PuzzleId'], r['FEN'], r['Moves'], int(r['Rating']), themes)
        if len(h) < per_band:
            heapq.heappush(h, item)
        elif key > h[0][0]:
            heapq.heapreplace(h, item)
    out = [x[1:] for h in bands.values() for x in h]
    random.Random(2026).shuffle(out)
    print(f'{n} endgame puzzles pass the filters; selected {len(out)} from {len(bands)} rating bands', flush=True)
    return out


_engine = None


def _init(engine_path):
    global _engine
    import signal
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    _engine = chess.engine.SimpleEngine.popen_uci(engine_path)
    _engine.configure({'Threads': 1, 'Hash': 64})


def analyse(item, nodes):
    pid, fen, moves, rating, themes = item
    b = chess.Board(fen)
    for u in moves.split():
        b.push_uci(u)
    if b.is_game_over():
        return None
    solver = not b.turn
    info = _engine.analyse(b, chess.engine.Limit(nodes=nodes))
    pv = info.get('pv') or []
    if not pv:
        return None
    reply = pv[0]
    score = info['score'].pov(solver)
    b.push(reply)
    if b.is_game_over():
        return None
    mate = score.mate()
    cp = None if mate is not None else score.score()
    etype = next((i for i, t in enumerate(TYPES) if t in themes), -1)
    pieces = chess.popcount(b.occupied)
    return [b.fen(), reply.uci(), cp, mate, pid, rating, etype, pieces]


def _work(args):
    item, nodes = args
    try:
        return analyse(item, nodes)
    except Exception as e:  # a crashed engine is replaced on the next start
        print('skip', item[0], e, file=sys.stderr)
        return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('csv'); ap.add_argument('out')
    ap.add_argument('--per-band', type=int, default=130)
    ap.add_argument('--nodes', type=int, default=400000)
    ap.add_argument('--min-pop', type=int, default=90)
    ap.add_argument('--min-plays', type=int, default=300)
    ap.add_argument('--max-rd', type=int, default=90)
    ap.add_argument('--min-eval', type=float, default=1.5, help='pawns; weaker positions are dropped')
    ap.add_argument('--min-mate', type=int, default=4, help='forced mates shorter than this are dropped')
    ap.add_argument('--workers', type=int, default=os.cpu_count() or 2)
    ap.add_argument('--engine', default='stockfish')
    ap.add_argument('--limit', type=int, default=0)
    a = ap.parse_args()
    engine = a.engine
    if engine == 'stockfish':
        for p in ('/opt/homebrew/bin/stockfish', '/usr/local/bin/stockfish', '/usr/games/stockfish'):
            if os.path.exists(p):
                engine = p
                break
    items = select(a.csv, a.per_band, a.min_pop, a.min_plays, a.max_rd)
    if a.limit:
        items = items[:a.limit]
    part = a.out + '.part.jsonl'
    done = {}
    if os.path.exists(part):
        for line in open(part):
            d = json.loads(line)
            done[d['id']] = d['row']
    todo = [x for x in items if x[0] not in done]
    print(f'{len(done)} already analysed, {len(todo)} to go', flush=True)
    t0 = time.time()
    with open(part, 'a') as f, mp.get_context('spawn').Pool(a.workers, _init, (engine,)) as pool:
        for i, (item, row) in enumerate(zip(todo, pool.imap(_work, [(x, a.nodes) for x in todo], chunksize=4)), 1):
            done[item[0]] = row
            f.write(json.dumps({'id': item[0], 'row': row}) + '\n')
            if i % 100 == 0:
                f.flush()
                rate = i / (time.time() - t0)
                print(f'{i}/{len(todo)}  {rate:.1f}/s  ~{(len(todo) - i) / rate / 60:.0f} min left', flush=True)
        pool.terminate()
    keep = []
    for row in done.values():
        if not row:
            continue
        cp, mate = row[2], row[3]
        if mate is not None:
            if mate >= a.min_mate:
                keep.append(row)
        elif cp is not None and cp >= a.min_eval * 100:
            keep.append(row)
    keep.sort(key=lambda r: r[5])
    json.dump({'v': 1, 'types': TYPES, 'rows': keep}, open(a.out, 'w'), separators=(',', ':'))
    print(f'wrote {len(keep)} winning positions to {a.out}')


if __name__ == '__main__':
    main()
