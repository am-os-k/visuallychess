"""Stockfish's evaluations of the positions of visuallychess's Memorisation games (December 2026).

    python3 make_memo_evals.py positions.json out.json [--depth 24] [--multipv 3] [--max-seconds 40]

positions.json comes from the app branch: node tools/memo_evals.mjs positions positions.json
(rows [key, fen]). For each position Stockfish searches to --depth with --multipv best lines (at most
--max-seconds a position); out.json gets { engine, depth, multipv, rows: [[key, depth, score, pv, …]] },
score from the side to move (centipawns, or "#3" / "#-2" for mate), pv = the line's first --plies
moves in UCI. node tools/memo_evals.mjs add out.json puts it in the app.

Stops and resumes: what is done is kept in out.json.part.jsonl, so running it again carries on.
"""
import argparse, json, multiprocessing as mp, os, shutil, sys, time

import chess, chess.engine

_engine = None


def _init(engine_path, hash_mb):
    global _engine
    import signal
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    _engine = chess.engine.SimpleEngine.popen_uci(engine_path)
    _engine.configure({'Threads': 1, 'Hash': hash_mb})


def score_text(s):
    m = s.mate()
    return f'#{m}' if m is not None else s.score()


def analyse(key, fen, depth, multipv, plies, max_seconds):
    b = chess.Board(fen)
    if b.is_game_over():
        return None
    infos = _engine.analyse(b, chess.engine.Limit(depth=depth, time=max_seconds), multipv=multipv, game=object())
    if isinstance(infos, dict):
        infos = [infos]
    row = [key, min(i.get('depth', 0) for i in infos)]
    for i in infos:
        pv = i.get('pv') or []
        if not pv or 'score' not in i:
            continue
        row += [score_text(i['score'].relative), ' '.join(m.uci() for m in pv[:plies])]
    return row if len(row) > 2 else None


def _work(args):
    (key, fen), depth, multipv, plies, max_seconds = args
    try:
        return key, analyse(key, fen, depth, multipv, plies, max_seconds)
    except Exception as e:  # a crashed engine is replaced on the next start
        print('skip', fen, e, file=sys.stderr)
        return key, None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('positions'); ap.add_argument('out')
    ap.add_argument('--depth', type=int, default=24)
    ap.add_argument('--multipv', type=int, default=3)
    ap.add_argument('--plies', type=int, default=6)
    ap.add_argument('--max-seconds', type=float, default=40)
    ap.add_argument('--hash', type=int, default=128, help='MB per Stockfish')
    ap.add_argument('--workers', type=int, default=max(1, (os.cpu_count() or 2) - 1))
    ap.add_argument('--engine', default='stockfish')
    a = ap.parse_args()
    engine = a.engine
    if engine == 'stockfish':
        for p in (shutil.which('stockfish'), '/opt/homebrew/bin/stockfish', '/usr/local/bin/stockfish', '/usr/games/stockfish'):
            if p and os.path.exists(p):
                engine = p
                break
        else:
            sys.exit('Stockfish not found. Install it with: brew install stockfish')
    probe = chess.engine.SimpleEngine.popen_uci(engine)
    name = probe.id.get('name', 'Stockfish')
    probe.quit()
    items = json.load(open(a.positions))['rows']
    print(f'{name} ({engine}): {len(items)} positions, depth {a.depth}, {a.multipv} lines, {a.workers} at a time', flush=True)
    part = a.out + '.part.jsonl'
    done = {}
    if os.path.exists(part):
        for line in open(part):
            d = json.loads(line)
            if d.get('depth') == a.depth and d.get('multipv') == a.multipv:
                done[d['key']] = d['row']
    todo = [x for x in items if x[0] not in done]
    print(f'{len(done)} already analysed, {len(todo)} to go', flush=True)
    t0 = time.time()
    with open(part, 'a') as f, mp.get_context('spawn').Pool(a.workers, _init, (engine, a.hash)) as pool:
        jobs = [(x, a.depth, a.multipv, a.plies, a.max_seconds) for x in todo]
        for i, (key, row) in enumerate(pool.imap_unordered(_work, jobs), 1):
            done[key] = row
            f.write(json.dumps({'key': key, 'depth': a.depth, 'multipv': a.multipv, 'row': row}) + '\n')
            f.flush()
            if i % 20 == 0 or i == len(todo):
                rate = i / (time.time() - t0)
                print(f'{i}/{len(todo)}  ~{(len(todo) - i) / rate / 60:.0f} min left', flush=True)
        pool.terminate()
    wanted = [x[0] for x in items]
    rows = [done[k] for k in wanted if done.get(k)]
    json.dump({'v': 1, 'engine': name, 'depth': a.depth, 'multipv': a.multipv, 'rows': rows}, open(a.out, 'w'), separators=(',', ':'))
    print(f'wrote {len(rows)} positions to {a.out} ({len(wanted) - len(rows)} without a result)')


if __name__ == '__main__':
    main()
