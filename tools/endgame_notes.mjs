// The endgame trainer's notes (December 2026). Endgames have no puzzles of their own: they start from
// the final position of an endgame puzzle in the puzzle batches this device has downloaded (any pool,
// played or not: the solution is behind you, nothing is spoilt). A puzzle ends with the solver's
// move, so the trainer needs the defender's best reply and Stockfish's evaluation after it (Easy /
// Medium / Hard filter on it, and puzzles that don't end clearly winning are left out). Those come
// from a small note per puzzle batch, which the app fetches for the batches it has when Endgames opens.
//
// endgames/analysis.json (committed): every endgame puzzle Stockfish has looked at, from
// tools/make_endgames.py (400k nodes a position) via tools/endgame_candidates.py:
//   { v, rows: [[puzzle id, reply (uci), eval cp (solver's view) or null, mate in N or null, pieces], …],
//     skipped: [puzzle ids not winning enough] }
//   node tools/endgame_notes.mjs add <make_endgames output.json> [more …]   adds new puzzles' analysis
// build.mjs then writes, for each puzzle file with analysed endgame puzzles, a note
// dist/puzzles/eg-<part>-<hash>.json: { v, part, rows: [[id, reply, cp, mate, pieces], …] } (only
// winning positions; named by its content, so it is kept like the puzzle files and never goes stale).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ANALYSIS = join('endgames', 'analysis.json');
const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'));

export function readAnalysis() {
  return existsSync(ANALYSIS) ? readJson(ANALYSIS) : { v: 1, rows: [], skipped: [] };
}

/** Add make_endgames.py outputs (rows [fen, reply, cp, mate, id, rating, type, pieces], skipped ids):
 *  puzzles not in the analysis yet are added; the ones already there keep their row. */
export function addAnalysis(inputs, { log = console.log } = {}) {
  const a = readAnalysis();
  const have = new Set([...a.rows.map((r) => r[0]), ...a.skipped]);
  let rows = 0, skipped = 0;
  for (const input of inputs) {
    const d = readJson(input);
    for (const r of d.rows) if (!have.has(r[4])) { have.add(r[4]); a.rows.push([r[4], r[1], r[2], r[3], r[7]]); rows++; }
    for (const id of d.skipped || []) if (!have.has(id)) { have.add(id); a.skipped.push(id); skipped++; }
  }
  a.rows.sort((x, y) => (x[0] < y[0] ? -1 : 1));
  a.skipped.sort();
  mkdirSync('endgames', { recursive: true });
  writeFileSync(ANALYSIS, `{"v":1,"rows":[\n${a.rows.map((r) => JSON.stringify(r)).join(',\n')}\n],"skipped":${JSON.stringify(a.skipped)}}\n`);
  log(`endgames: +${rows} positions, +${skipped} not winning enough; ${a.rows.length} positions, ${a.skipped.length} left out in all`);
  return a;
}

/** A note for each puzzle file with analysed endgame puzzles, written to outDir: { puzzle file: note file }. */
export function writeNotes(puzzleFiles, puzzleDir, outDir) {
  const byId = new Map(readAnalysis().rows.map((r) => [r[0], r]));
  const map = {};
  for (const f of puzzleFiles) {
    const d = readJson(join(puzzleDir, f));
    const id = (d.fields || ['id']).indexOf('id');
    const rows = d.rows.map((r) => byId.get(r[id])).filter(Boolean);
    if (!rows.length) continue;
    const part = f.replace(/-[0-9a-f]{10}\.json$/, '');
    const text = JSON.stringify({ v: 1, part, rows });
    const note = `eg-${part}-${createHash('sha1').update(text).digest('hex').slice(0, 10)}.json`;
    writeFileSync(join(outDir, note), text);
    map[f] = note;
  }
  return map;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, ...inputs] = process.argv.slice(2);
  if (cmd !== 'add' || !inputs.length) { console.log('usage: node tools/endgame_notes.mjs add <make_endgames output.json> [more …]'); process.exit(1); }
  addAnalysis(inputs);
}
