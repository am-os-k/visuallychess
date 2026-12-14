// Endgames from the downloaded puzzle batches (src/endgame.js, tools/endgame_notes.mjs), counted on the
// server: nothing on Home; opening Endgames first fetches the smallest batch (Blind storm's part 1) and
// its note, never the old endgames.json; a batch a puzzle page brought in gives its endgames too (its
// note); every position is a downloaded endgame puzzle with Stockfish's reply; running low fetches
// another batch; positions you haven't played first; notes kept offline across a reload; the installed
// app keeps the notes of its batches; and the notes tool adding analysis without duplicates.
// Serves dist/ itself (on :8773, so it can count requests).
//   node test-egnotes.mjs
import puppeteer from 'puppeteer-core';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, extname } from 'node:path';
import { tmpdir } from 'node:os';
import { addAnalysis, writeNotes } from './tools/endgame_notes.mjs';

const PORT = 8773, URL = `http://localhost:${PORT}/`, DIST = new globalThis.URL('./dist/', import.meta.url).pathname;
let fails = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) fails++; };

// --------------------------------------------------------------- server ---
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.wasm': 'application/wasm', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const hits = new Map();
const count = (re) => [...hits].filter(([p]) => re.test(p)).reduce((s, [, n]) => s + n, 0);
const NOTE = (part = '[a-z]+-\\d+|starter') => new RegExp(`^/puzzles/eg-(${part})-[0-9a-f]+\\.json$`);
const BR = (k = '\\d+') => new RegExp(`^/puzzles/br-${k}-[0-9a-f]+\\.json$`);
const ST = /^\/puzzles\/starter-/, OLD = /^\/endgames\.json$/;
const server = createServer((req, res) => {
  const path = decodeURIComponent(new globalThis.URL(req.url, URL).pathname);
  hits.set(path, (hits.get(path) || 0) + 1);
  const file = join(DIST, path.endsWith('/') ? path + 'index.html' : path);
  if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(PORT, r));
const notes = readdirSync(join(DIST, 'puzzles')).filter((f) => /^eg-/.test(f));
check(notes.some((f) => /^eg-br-1-/.test(f)) && notes.some((f) => /^eg-starter-/.test(f)), 'dist has notes (Blind storm part 1, starter set, …)', `${notes.length}`);
check(!existsSync(join(DIST, 'endgames.json')) && !readFileSync(join(DIST, 'sw.js'), 'utf8').includes("'endgames.json'"), 'no endgames.json any more (not in dist, not in the offline copy)');

const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const errors = [];
async function open(ctx, { installed = false } = {}) {
  const page = await ctx.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.evaluateOnNewDocument((inst) => {
    try { localStorage.setItem('bt.test.parts', '1'); } catch { /* */ }   // batches as for a visitor (main.js testAll)
    if (inst) Object.defineProperty(navigator, 'standalone', { get: () => true });   // the home-screen app on an iPhone
  }, installed);
  await page.goto(URL, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__bt && navigator.serviceWorker.controller, { timeout: 30000 });
  return page;
}
const cached = (page) => page.evaluate(async () => (await (await caches.open('bt-data')).keys()).map((r) => new URL(r.url).pathname));
const settle = (page) => page.waitForNetworkIdle({ idleTime: 800, timeout: 30000 }).catch(() => {});
const eg = (page) => page.evaluate(() => window.__bt.egParts);
const setSel = (page, id, v) => page.evaluate((i, x) => { const e = document.getElementById(i); e.value = x; e.dispatchEvent(new Event('change')); }, id, v);
// the position on the board: a downloaded puzzle, set up after its moves and the defender's reply
const posCheck = (page) => page.evaluate(() => {
  const p = window.__bt.eg?.pos;
  if (!p || p.src !== 'puzzle') return { ok: false, why: 'no puzzle position' };
  const pz = window.__bt.puzzleById(p.id);
  return { ok: !!pz && /endgame/.test(pz.themes.join(' ')) && !!p.fen && p.lastMove.length === 2, id: p.id, pool: pz?.pools?.[0], fen: p.fen };
});

// ------------------------------------------------- 1. a visitor -----------
const ctx = await b.createBrowserContext();
let page = await open(ctx);
await settle(page);
check(count(NOTE()) === 0 && count(BR()) === 0 && count(ST) === 0 && count(OLD) === 0, 'Home: no puzzles, no notes downloaded');
await page.evaluate(() => window.__bt.showTab('endgames'));
await page.waitForFunction(() => window.__bt.eg?.pos?.src === 'puzzle', { timeout: 30000 });
await settle(page);
check(count(BR('1')) === 1 && count(BR()) === 1 && count(ST) === 0, 'Endgames first: the smallest batch (Blind storm part 1) once, nothing else');
check(count(NOTE('br-1')) === 1 && count(NOTE()) === 1, 'and its note, once');
check(count(OLD) === 0, 'the old endgames.json is never fetched');
let pc = await posCheck(page);
check(pc.ok && pc.pool === 'br', 'the position is an endgame puzzle of that batch, after its moves and the reply', JSON.stringify(pc));
check((await cached(page)).some((p) => NOTE('br-1').test(p)), 'the note is kept in the offline copy');
const msg1 = await page.$eval('#eb-msg', (e) => e.textContent);
check(/^[\d,]+ positions? match in the puzzles downloaded so far/.test(msg1), 'the count says it is what is downloaded so far', msg1);
const first = (await eg(page)).positions;

// --------------------------- 2. a puzzle page brings a batch: its endgames too
await page.evaluate(() => window.__bt.showTab('train'));
await page.waitForFunction(() => window.__bt.cur, { timeout: 60000 });
await settle(page);
await page.evaluate(() => window.__bt.showTab('endgames')); await page.evaluate(() => window.__bt.egNew()); await settle(page);
let st = await eg(page);
check(count(NOTE('starter')) === 1 && st.positions > first, 'after Tactics: the starter set\'s note, more positions', `${first} → ${st.positions}`);

// ------------------------------------- 3. running low: another batch ------
const brBefore = count(BR());
await setSel(page, 'eb-level', 'hard'); await setSel(page, 'eb-type', 'queenEndgame');
await page.waitForFunction(() => window.__bt.eg?.pos?.typeName === 'Queen ending', { timeout: 60000 }).catch(() => {});
await settle(page);
check(count(BR()) > brBefore, 'few fresh queen endings at Hard: another Blind storm batch fetched', `${brBefore} → ${count(BR())}`);
pc = await posCheck(page);
check(pc.ok && (await page.evaluate(() => window.__bt.eg.pos.typeName)) === 'Queen ending', 'the position follows the changed settings', JSON.stringify(pc));

// ------------------------------------- 4. positions you haven't played first
const run = await page.evaluate(async () => {
  const seen = new Set();
  for (let i = 0; i < 25; i++) {
    await window.__bt.egNew();
    const k = window.__bt.eg.pos.key;
    if (seen.has(k)) return { repeat: k, n: seen.size, msg: document.getElementById('eb-msg').textContent };
    seen.add(k);
    window.__bt.progress.endgames.push({ u: 'x' + i, key: k, mode: 'blind', ok: true, reason: 'test', t: Date.now() - 1000 * (40 - i), used: 1, moves: 1 });
  }
  return { repeat: null, n: seen.size };
});
// (a repeat only once every batch is in and every matching position was played)
check(run.repeat === null || (!/downloaded so far/.test(run.msg) && run.msg.startsWith(`${run.n} position`)), 'no position repeats while unplayed ones are left', JSON.stringify(run));

// ------------------------------------------------ 5. a reload remembers ----
const notesBefore = count(NOTE()), have = (await eg(page)).notes;
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt.eg?.pos, { timeout: 60000 });
await settle(page);
st = await eg(page);
check(st.notes >= have && count(NOTE()) === notesBefore, 'after a reload: the notes come from the offline copy', `${have} → ${st.notes} notes, +${count(NOTE()) - notesBefore} downloads`);
await ctx.close();

// ------------------------------------------- 6. the installed app ---------
const appCtx = await b.createBrowserContext();
const n0 = count(NOTE());
page = await open(appCtx, { installed: true });
await page.waitForFunction(() => (window.__bt.egParts?.notes || 0) >= 3, { timeout: 60000 }).catch(() => {});
await settle(page);
st = await eg(page);
const kept = (await cached(page)).filter((p) => NOTE().test(p)).length;
check(st.notes >= 3 && kept === st.notes, 'installed app: the notes of its batches kept for offline', `${st.notes} notes, ${kept} kept`);
check(count(NOTE()) - n0 === st.notes, 'each downloaded once', `+${count(NOTE()) - n0}`);
await appCtx.close();

// ----------------------------------------------- 7. the notes tool --------
const dir = mkdtempSync(join(tmpdir(), 'egnotes-'));
const here = process.cwd();
try {
  process.chdir(dir);
  const out = (rows, skipped) => ({ v: 1, types: [], rows: rows.map(([id, cp]) => ['8/8/8/8/8/8/8/K6k w - - 0 1', 'a1a2', cp, null, id, 1500, -1, 3]), skipped });
  writeFileSync('a.json', JSON.stringify(out([['p1', 300], ['p2', 900]], ['s1'])));
  writeFileSync('b.json', JSON.stringify(out([['p2', 100], ['p3', 500]], ['s1', 's2'])));
  addAnalysis(['a.json'], { log: () => {} });
  const a = addAnalysis(['b.json'], { log: () => {} });
  check(JSON.stringify(a.rows.map((r) => [r[0], r[2]])) === '[["p1",300],["p2",900],["p3",500]]' && JSON.stringify(a.skipped) === '["s1","s2"]',
    'notes tool: new puzzles added, analysed ones kept, no duplicates', JSON.stringify(a));
  mkdirSync('pz'); mkdirSync('out');
  writeFileSync('pz/vs-1-0123456789.json', JSON.stringify({ fields: ['id', 'fen'], rows: [['p1', 'x'], ['q9', 'y'], ['p3', 'z']] }));
  writeFileSync('pz/ol-1-0123456789.json', JSON.stringify({ fields: ['id', 'fen'], rows: [['q1', 'x']] }));
  const map = writeNotes(['vs-1-0123456789.json', 'ol-1-0123456789.json'], 'pz', 'out');
  const note = map['vs-1-0123456789.json'] && JSON.parse(readFileSync(join('out', map['vs-1-0123456789.json']), 'utf8'));
  check(Object.keys(map).length === 1 && /^eg-vs-1-[0-9a-f]{10}\.json$/.test(map['vs-1-0123456789.json']) && note.rows.map((r) => r[0]).join() === 'p1,p3',
    'a note only for files with analysed endgames, holding just theirs', JSON.stringify(map));
} finally { process.chdir(here); rmSync(dir, { recursive: true, force: true }); }

check(errors.length === 0, 'no page errors', errors.slice(0, 3).join(' | '));
await b.close();
server.close();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
