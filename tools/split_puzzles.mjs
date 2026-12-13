// Split the puzzle file into a starter set and pool parts (December 2026), so a visitor downloads a
// small starter set first and then, per pool, the next part whenever they run low (src/puzzlestore.js).
//
//   node tools/split_puzzles.mjs <puzzles-app.json>         first split, or add new puzzles
//   node tools/split_puzzles.mjs <puzzles-app.json> --fresh  start over (every file new: everyone
//                                                            downloads again what they use)
//   node tools/split_puzzles.mjs <blind-tactics-app.json>   a blind pool (its "kind" field says which):
//   node tools/split_puzzles.mjs <blind-runs-app.json>      first split, or add new puzzles
// build.mjs runs it when given puzzle files, then copies puzzles/ into dist/puzzles/.
//
// Pools (a puzzle can be in a visualisation pool and an opening pool at once):
//   vs  Visualisation tactics, 1–10 hidden plies    6 parts
//   vl  Visualisation tactics, 11–20 hidden plies   6 parts
//   os  Opening, games of 5–10 plies                all of it in the starter set
//   ol  Opening, games of 11–20 plies               3 parts
// The starter set holds 75 puzzles per 100 rating points of vs and of vl, all of os and 150 per game
// length of ol. Every part holds an equal share of each 100-point rating band, so any part serves any
// rating. Rare themes (fewer than 1,000 puzzles among the visualisation puzzles at the first split)
// all go into part 1 of their pool; the app weights them back to their real share (puzzlestore.js).
//
// The blind modes have pools of their own (December 2026), from their own files (the pipeline's
// tools/blind_pools.py; puzzles in none of the pools above, so playing blind never uses up a
// visualisation puzzle):
//   bt  Blind tactics (full game info)              a starter part (75 per 100 points) + 7 parts
//   br  Blind storm and Blind streak (lean rows)    a starter part (100 per 100 points) + 4 parts
// Each has its own starter set as its part 1 (marked starter in the manifest), so a blind page first
// loads a small set of its own puzzles and nothing of the other pools; every later part holds an
// equal share of each 100-point band, each phase (and for br each number of moves). No rare-theme part.
//
// Files never change once written: a later run with more puzzles adds new parts at the end of their
// pool (a new part of os, whose puzzles everyone gets, is marked eager: fetched as soon as that pool is
// used), and puzzles missing from the new file go on the manifest's removed list. A puzzle whose data
// changed keeps its old row (use --fresh for a big rework). Each file is self-contained (its own
// theme, opening and tag lists) in the app's v2 format, named by a hash of its content.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DIR = 'puzzles';
const MANIFEST = join(DIR, 'manifest.json');
export const PARTS = { vs: 6, vl: 6, ol: 3 };
const STARTER_PER_BAND = 75, STARTER_PER_LENGTH = 150, RARE_UNDER = 1000;
export const POOL_NAMES = { vs: 'Visualisation tactics, 1-10 hidden plies', vl: 'Visualisation tactics, 11-20 hidden plies',
  os: 'Opening, 5-10 plies', ol: 'Opening, 11-20 plies' };
// the blind pools: the kind of their input file → pool, parts after the starter part, its puzzles per
// 100-point band, name
export const BLIND = { 'blind-tactics': { pool: 'bt', parts: 7, starter: 75, name: 'Blind tactics' },
  'blind-runs': { pool: 'br', parts: 4, starter: 100, name: 'Blind storm and Blind streak' } };

// rows of the v2 format: 2 hidden moves, 5 rating, 9 themes, 10 opening, 13 ply, 19 opening tags, 21 oc
const hlenOf = (r) => (r[2] ? r[2].split(' ').length : 0);
/** The pools a row belongs to. */
export function poolsOf(r) {
  const out = [], h = hlenOf(r);
  if (h > 0) out.push(h <= 10 ? 'vs' : 'vl');
  if (r[21] > 0) out.push(r[13] <= 10 ? 'os' : 'ol');
  return out;
}
function rng(seed) {   // mulberry32: the same split on every machine
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const shuffle = (a, rand) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const groupBy = (arr, key) => { const m = new Map(); for (const x of arr) { const k = key(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };
const byKey = (m) => [...m.keys()].sort((a, b) => a - b).map((k) => m.get(k));

/** The column of each field of a v2 file (its own fields list: the blind runs' rows are shorter). */
const columns = (src) => Object.fromEntries(src.fields.map((n, i) => [n, i]));
/** One self-contained file in the v2 format: rows decoded to names, then re-coded with its own lists. */
function encode(src, items, extra = {}) {
  const { themes: T, opening: O, openingTags: G } = columns(src);
  const themes = T == null ? [] : [...new Set(items.flatMap((x) => x.r[T].map((i) => src.themes[i])))].sort();
  const openings = O == null ? [] : [...new Set(items.map((x) => src.openings[x.r[O]]))].sort();
  const tags = G == null ? [] : [...new Set(items.flatMap((x) => x.r[G].map((i) => src.tags[i])))].sort();
  const ti = new Map(themes.map((t, i) => [t, i])), oi = new Map(openings.map((t, i) => [t, i])), gi = new Map(tags.map((t, i) => [t, i]));
  const rows = items.slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map(({ r }) => {
    const o = r.slice();
    if (T != null) o[T] = r[T].map((i) => ti.get(src.themes[i])).sort((a, b) => a - b);
    if (O != null) o[O] = oi.get(src.openings[r[O]]);
    if (G != null) o[G] = r[G].map((i) => gi.get(src.tags[i]));
    return o;
  });
  return JSON.stringify({ version: 2, ...extra, fields: src.fields, themes, openings, tags, count: rows.length, rows });
}
function writeFile(prefix, text) {
  const f = `${prefix}-${createHash('sha1').update(text).digest('hex').slice(0, 10)}.json`;
  writeFileSync(join(DIR, f), text);
  return f;
}
const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'));

export function split(input, { fresh = false, log = console.log } = {}) {
  const src = readJson(input);
  if (src.version !== 2) throw new Error(`${input}: expected the v2 puzzle format`);
  const items = src.rows.map((r) => ({ r, id: r[0], pools: poolsOf(r), band: Math.floor(r[5] / 100),
    themes: r[9].map((i) => src.themes[i]) }));
  if (fresh) rmSync(DIR, { recursive: true, force: true });
  mkdirSync(DIR, { recursive: true });
  const meta = { generated: src.generated, source: src.source, settings: src.settings };
  const total = (m, rare) => {
    for (const p of Object.keys(POOL_NAMES)) m.pools[p].n = m.pools[p].r = 0;
    const gone = new Set(m.removed);
    for (const x of items) {
      if (gone.has(x.id)) continue;
      const isRare = x.themes.some((t) => rare.has(t));
      for (const p of x.pools) { m.pools[p].n++; if (isRare) m.pools[p].r++; }
    }
  };

  if (!existsSync(MANIFEST)) {
    // ------------------------------------------------------------ first split --
    const rand = rng(20261213);
    const count = new Map();
    for (const x of items) if (x.pools.some((p) => p === 'vs' || p === 'vl')) for (const t of x.themes) count.set(t, (count.get(t) || 0) + 1);
    const rare = [...count].filter(([, n]) => n < RARE_UNDER).map(([t]) => t).sort();
    const R = new Set(rare);
    const isRare = (x) => x.themes.some((t) => R.has(t));
    const inPool = (p) => items.filter((x) => x.pools.includes(p));
    const starter = new Set();
    for (const p of ['vs', 'vl']) for (const band of byKey(groupBy(inPool(p), (x) => x.band))) for (const x of shuffle(band, rand).slice(0, STARTER_PER_BAND)) starter.add(x.id);
    for (const x of inPool('os')) starter.add(x.id);
    for (const len of byKey(groupBy(inPool('ol'), (x) => x.r[13]))) for (const x of shuffle(len, rand).slice(0, STARTER_PER_LENGTH)) starter.add(x.id);
    const m = { v: 1, ...meta, rare, removed: [], pools: {} };
    const st = items.filter((x) => starter.has(x.id));
    m.starter = { f: writeFile('starter', encode(src, st, { part: 'starter' })), n: st.length };
    for (const p of Object.keys(POOL_NAMES)) m.pools[p] = { name: POOL_NAMES[p], parts: [] };
    for (const [p, K] of Object.entries(PARTS)) {
      const rest = inPool(p).filter((x) => !starter.has(x.id));
      const parts = Array.from({ length: K }, () => []);
      for (const x of rest) if (isRare(x)) parts[0].push(x);
      // normal puzzles: each 100-point band shuffled and dealt round the parts, starting where the
      // last band stopped, so every part gets the same share of every band
      let k = 0;
      for (const band of byKey(groupBy(rest.filter((x) => !isRare(x)), (x) => x.band))) for (const x of shuffle(band, rand)) { parts[k].push(x); k = (k + 1) % K; }
      parts.forEach((list, i) => {
        m.pools[p].parts.push({ f: writeFile(`${p}-${i + 1}`, encode(src, list, { part: `${p}-${i + 1}` })), n: list.length, r: list.filter(isRare).length });
      });
    }
    total(m, R);
    writeFileSync(MANIFEST, JSON.stringify(m, null, 1));
    log(`split ${items.length} puzzles: starter ${st.length}, ${Object.entries(m.pools).map(([p, x]) => `${p} ${x.n} (${x.parts.length} parts)`).join(', ')}; ${rare.length} rare themes`);
    return m;
  }

  // ---------------------------------------------------------- add / remove --
  const m = readJson(MANIFEST);
  const R = new Set(m.rare);
  const files = [m.starter.f, ...Object.keys(POOL_NAMES).flatMap((p) => m.pools[p].parts.map((y) => y.f))];   // (not the blind pools)
  const have = new Set();
  for (const f of files) for (const r of readJson(join(DIR, f)).rows) have.add(r[0]);
  const now = new Set(items.map((x) => x.id));
  const removed = [...have].filter((id) => !now.has(id));
  m.removed = [...new Set([...m.removed, ...removed])].filter((id) => !now.has(id)).sort();
  const added = items.filter((x) => !have.has(x.id));
  for (const p of Object.keys(POOL_NAMES)) {
    const list = added.filter((x) => x.pools.includes(p));
    if (!list.length) continue;
    const parts = m.pools[p].parts;
    const size = Math.max(500, Math.round(parts.reduce((s, x) => s + x.n, 0) / Math.max(1, parts.length)) || 0);
    for (let i = 0; i < list.length; i += size) {
      const chunk = list.slice(i, i + size), k = parts.length + 1;
      parts.push({ f: writeFile(`${p}-${k}`, encode(src, chunk, { part: `${p}-${k}` })), n: chunk.length,
        r: chunk.filter((x) => x.themes.some((t) => R.has(t))).length, ...(p === 'os' ? { eager: true } : {}) });
    }
  }
  // files no longer listed (from an earlier --fresh) are left out of dist by build.mjs
  total(m, R);
  writeFileSync(MANIFEST, JSON.stringify(m, null, 1));
  log(`puzzles: ${added.length} new (${Object.keys(POOL_NAMES).map((p) => `${p} ${m.pools[p].parts.length} parts`).join(', ')}), ${removed.length} removed now, ${m.removed.length} removed in all`);
  return m;
}

/** The kind of a puzzle file ('blind-tactics', 'blind-runs'; null: the main file), from its first bytes. */
export function kindOf(input) {
  const head = readFileSync(input, { encoding: 'utf8' }).slice(0, 4000);   // (the kind comes right after the version)
  return /"kind"\s*:\s*"([^"]+)"/.exec(head)?.[1] || null;
}

/** A blind pool from its own file (after the main split): cut into parts the first time, later new
 *  puzzles as new parts at the end and missing ones on the removed list, as above. */
export function splitBlind(input, { log = console.log } = {}) {
  const src = readJson(input);
  const B = BLIND[src.kind];
  if (src.version !== 2 || !B) throw new Error(`${input}: expected a blind pool file (v2, kind blind-tactics or blind-runs)`);
  if (!existsSync(MANIFEST)) throw new Error(`no ${MANIFEST}: split the main puzzle file first`);
  const m = readJson(MANIFEST), p = B.pool, F = columns(src);
  // a puzzle never sits in two kinds of pool (the pick leaves out the app's puzzles; this is a guard)
  const main = new Set();
  for (const f of [m.starter.f, ...Object.keys(POOL_NAMES).flatMap((q) => m.pools[q].parts.map((y) => y.f))]) for (const r of readJson(join(DIR, f)).rows) main.add(r[0]);
  const ph = (th) => (th.includes('endgame') ? 'e' : th.includes('opening') ? 'o' : 'm');
  const items = src.rows.filter((r) => !main.has(r[F.id])).map((r) => {
    const themes = r[F.themes].map((i) => src.themes[i]);
    // dealt per 100-point band and phase (storm/streak: and number of moves), so every part has the mix
    const band = Math.floor(r[F.rating] / 100);
    return { r, id: r[F.id], band, group: `${band}|${ph(themes)}|${p === 'br' ? r[F.solution].split(' ').length : ''}` };
  });
  const skipped = src.rows.length - items.length;
  const tag = (k) => ({ part: `${p}-${k}`, pool: p });
  if (!m.pools[p]) {
    const rand = rng(p === 'bt' ? 20261214 : 20261215);
    // the starter part: B.starter puzzles of each 100-point band, at random
    const starter = new Set();
    for (const band of byKey(groupBy(items, (x) => x.band))) for (const x of shuffle(band, rand).slice(0, B.starter)) starter.add(x.id);
    const parts = [items.filter((x) => starter.has(x.id)), ...Array.from({ length: B.parts }, () => [])];
    // the rest dealt round the other parts, group by group (band, phase, length), so each gets its share
    const groups = groupBy(items.filter((x) => !starter.has(x.id)), (x) => x.group);
    let k = 0;
    for (const key of [...groups.keys()].sort()) for (const x of shuffle(groups.get(key), rand)) { parts[1 + k].push(x); k = (k + 1) % B.parts; }
    m.pools[p] = { name: B.name, own: true, parts: parts.map((list, i) => ({ f: writeFile(`${p}-${i + 1}`, encode(src, list, tag(i + 1))), n: list.length, r: 0, ...(i ? {} : { starter: true }) })) };
    log(`${p}: ${items.length} puzzles, a starter part and ${B.parts} parts (${m.pools[p].parts.map((x) => x.n).join(', ')})${skipped ? `; ${skipped} left out (in the other pools)` : ''}`);
  } else {
    const have = new Set();
    for (const x of m.pools[p].parts) for (const r of readJson(join(DIR, x.f)).rows) have.add(r[0]);
    const now = new Set(items.map((x) => x.id));
    const removed = [...have].filter((id) => !now.has(id));
    m.removed = [...new Set([...m.removed, ...removed])].filter((id) => !now.has(id)).sort();
    const added = items.filter((x) => !have.has(x.id)), parts = m.pools[p].parts, full = parts.filter((x) => !x.starter);
    const size = Math.max(500, Math.round(full.reduce((s, x) => s + x.n, 0) / Math.max(1, full.length)));
    for (let i = 0; i < added.length; i += size) {
      const chunk = added.slice(i, i + size), k = parts.length + 1;
      parts.push({ f: writeFile(`${p}-${k}`, encode(src, chunk, tag(k))), n: chunk.length, r: 0 });
    }
    log(`${p}: ${added.length} new (${parts.length} parts), ${removed.length} removed now`);
  }
  const gone = new Set(m.removed);
  m.pools[p].n = items.filter((x) => !gone.has(x.id)).length;
  m.pools[p].r = 0;
  m[`${p}Source`] = { generated: src.generated, source: src.source, settings: src.settings };
  writeFileSync(MANIFEST, JSON.stringify(m, null, 1));
  return m;
}

/** The files the manifest lists (starter + every part). */
export function listed(m) { return [m.starter.f, ...Object.values(m.pools).flatMap((x) => x.parts.map((y) => y.f))]; }

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const input = process.argv[2];
  if (!input) { console.log('usage: node tools/split_puzzles.mjs <puzzles-app.json> [--fresh] | <blind-tactics-app.json> | <blind-runs-app.json>'); process.exit(1); }
  if (kindOf(input)) splitBlind(input);
  else split(input, { fresh: process.argv.includes('--fresh') });
  console.log(`files in ${DIR}/:`, readdirSync(DIR).length);
}
