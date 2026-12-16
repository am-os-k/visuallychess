// Stockfish's evaluations of the Memorisation games (December 2026), so that stepping through a
// game with the Stockfish switch on shows the evaluation, best lines and arrows at once instead of
// searching each position in the browser. Stockfish runs on a computer, not in the app:
//
//   node tools/memo_evals.mjs positions out.json   the positions of public/games.json that have no
//        evaluation yet: [key, fen] rows for tools/make_memo_evals.py (on the Mac: mac-scripts branch,
//        tools/memo-evals/run.sh)
//   node tools/memo_evals.mjs add result.json      adds make_memo_evals.py's result to memo/evals.json
//   node tools/memo_evals.mjs check                how many game positions have an evaluation
//
// memo/evals.json (committed): { v, engine, depth, multipv, rows: { key: [depth, score, pv, score, pv, …] } }
//   key   the position: the first four fields of its FEN as chess.js writes it (no move counters, so a
//         position reached in two games is analysed once)
//   score from the side to move, as Stockfish gives it: centipawns (a number) or "#3" / "#-2" (mate)
//   pv    the line's first moves, UCI, space separated; the best line first
// build.mjs writes the rows of the positions in public/games.json to dist/games-evals-<hash>.json
// (named by its content, downloaded the first time a Memorisation game opens, kept offline: sw.js).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';

export const EVALS = join('memo', 'evals.json');
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'));
export const evalKey = (fen) => fen.split(' ').slice(0, 4).join(' ');

export function readEvals() {
  return existsSync(EVALS) ? readJson(EVALS) : { v: 1, rows: {} };
}

/** Every position of the built-in games that can be searched (not checkmate or stalemate): Map key -> fen. */
export function gamePositions(gamesFile = join('public', 'games.json')) {
  const out = new Map();
  for (const g of readJson(gamesFile).games) {
    const c = new Chess(g.fen || START);
    const put = () => { if (!c.isGameOver() && !out.has(evalKey(c.fen()))) out.set(evalKey(c.fen()), c.fen()); };
    put();
    for (const s of g.moves) { c.move(s); put(); }
  }
  return out;
}

function writeEvals(e) {
  const keys = Object.keys(e.rows).sort();
  mkdirSync('memo', { recursive: true });
  writeFileSync(EVALS, `{"v":1,"engine":${JSON.stringify(e.engine || '')},"depth":${e.depth || 0},"multipv":${e.multipv || 0},"rows":{\n`
    + keys.map((k) => `${JSON.stringify(k)}:${JSON.stringify(e.rows[k])}`).join(',\n') + '\n}}\n');
}

/** Adds make_memo_evals.py's result ({ engine, depth, multipv, rows: [[key, depth, score, pv, …]] }):
 *  new positions are added, positions already there get the new row only if it searched deeper. */
export function addEvals(inputs, { log = console.log } = {}) {
  const e = readEvals();
  let added = 0, better = 0;
  for (const input of inputs) {
    const d = readJson(input);
    for (const [key, ...row] of d.rows) {
      const old = e.rows[key];
      if (!old) added++; else if (old[0] < row[0]) better++; else continue;
      e.rows[key] = row;
    }
    e.engine = d.engine || e.engine; e.depth = d.depth || e.depth; e.multipv = d.multipv || e.multipv;
  }
  writeEvals(e);
  log(`memorisation evals: +${added} positions, ${better} searched deeper; ${Object.keys(e.rows).length} in all (${EVALS})`);
  return e;
}

/** The evaluations of the built-in games' positions, for the app: { file, text, have, missing }. */
export function appEvals() {
  const rows = readEvals().rows, want = gamePositions(), d = {};
  let missing = 0;
  for (const key of [...want.keys()].sort()) { if (rows[key]) d[key] = rows[key]; else missing++; }
  const have = Object.keys(d).length;
  const text = JSON.stringify({ v: 1, d });
  const file = have ? `games-evals-${createHash('sha1').update(text).digest('hex').slice(0, 10)}.json` : '';
  return { file, text, have, missing };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd === 'positions' && args[0]) {
    const rows = readEvals().rows;
    const todo = [...gamePositions()].filter(([k]) => !rows[k]);
    writeFileSync(args[0], `{"v":1,"rows":[\n${todo.map((r) => JSON.stringify(r)).join(',\n')}\n]}\n`);
    console.log(`${todo.length} positions without an evaluation -> ${args[0]}`);
  } else if (cmd === 'add' && args.length) {
    addEvals(args);
  } else if (cmd === 'check') {
    const a = appEvals();
    console.log(`${a.have} of ${a.have + a.missing} positions of the Memorisation games have an evaluation${a.missing ? ` (${a.missing} missing: node tools/memo_evals.mjs positions out.json)` : ''}`);
  } else {
    console.log('usage: node tools/memo_evals.mjs positions out.json | add result.json … | check');
    process.exit(1);
  }
}
