// Split the puzzle file into a starter set and pool parts (December 2026), so a visitor downloads a
// small starter set first and then, per pool, the next part whenever they run low (src/puzzlestore.js).
//
//   node tools/split_puzzles.mjs <puzzles-app.json>         first split, or add new puzzles
//   node tools/split_puzzles.mjs <puzzles-app.json> --fresh  start over (every file new: everyone
//                                                            downloads again what they use)
// build.mjs runs it when given a puzzle file, then copies puzzles/ into dist/puzzles/.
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

/** One self-contained file in the v2 format: rows decoded to names, then re-coded with its own lists. */
function encode(src, items, extra = {}) {
  const themes = [...new Set(items.flatMap((x) => x.r[9].map((i) => src.themes[i])))].sort();
  const openings = [...new Set(items.map((x) => src.openings[x.r[10]]))].sort();
  const tags = [...new Set(items.flatMap((x) => x.r[19].map((i) => src.tags[i])))].sort();
  const ti = new Map(themes.map((t, i) => [t, i])), oi = new Map(openings.map((t, i) => [t, i])), gi = new Map(tags.map((t, i) => [t, i]));
  const rows = items.slice().sort((a, b) => (a.r[0] < b.r[0] ? -1 : a.r[0] > b.r[0] ? 1 : 0)).map(({ r }) => {
    const o = r.slice();
    o[9] = r[9].map((i) => ti.get(src.themes[i])).sort((a, b) => a - b);
    o[10] = oi.get(src.openings[r[10]]);
    o[19] = r[19].map((i) => gi.get(src.tags[i]));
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
  const files = [m.starter.f, ...Object.values(m.pools).flatMap((x) => x.parts.map((y) => y.f))];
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
  log(`puzzles: ${added.length} new (${Object.entries(m.pools).map(([p, x]) => `${p} ${x.parts.length} parts`).join(', ')}), ${removed.length} removed now, ${m.removed.length} removed in all`);
  return m;
}

/** The files the manifest lists (starter + every part). */
export function listed(m) { return [m.starter.f, ...Object.values(m.pools).flatMap((x) => x.parts.map((y) => y.f))]; }

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const input = process.argv[2];
  if (!input) { console.log('usage: node tools/split_puzzles.mjs <puzzles-app.json> [--fresh]'); process.exit(1); }
  split(input, { fresh: process.argv.includes('--fresh') });
  console.log(`files in ${DIR}/:`, readdirSync(DIR).length);
}
