// Puzzles in parts (src/puzzlestore.js, tools/split_puzzles.mjs), counted on the server: the starter set
// on the first puzzle page; the next part of a pool when you run low near your rating (a theme filter);
// rare themes all in part 1 and picked at their real share; parts remembered across reloads and kept
// offline; short openings exact from the starter set, long ones refilled; Blind storm from what is
// there; the installed app with part 1 of every pool at start; and the split tool adding new puzzles
// as new parts without touching the old files.
// Serves dist/ itself (on :8768, so it can count requests and stop to play "offline").
//   node test-parts.mjs
import puppeteer from 'puppeteer-core';
import { createServer } from 'node:http';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, extname } from 'node:path';
import { tmpdir } from 'node:os';
import { split } from './tools/split_puzzles.mjs';

const PORT = 8768, URL = `http://localhost:${PORT}/`, DIST = new globalThis.URL('./dist/', import.meta.url).pathname;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) fails++; };

// --------------------------------------------------------------- server ---
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.wasm': 'application/wasm', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const hits = new Map(), order = [];
const count = (re) => [...hits].filter(([p]) => re.test(p)).reduce((s, [, n]) => s + n, 0);
const ST = /^\/puzzles\/starter-/, PART = (pool, k = '\\d+') => new RegExp(`^/puzzles/${pool}-${k}-[0-9a-f]+\\.json$`);
const ANY_PART = /^\/puzzles\/(vs|vl|os|ol)-\d+-/;
let server = null;
function serve() {
  server = createServer((req, res) => {
    const path = decodeURIComponent(new globalThis.URL(req.url, URL).pathname);
    hits.set(path, (hits.get(path) || 0) + 1); order.push(path);
    const file = join(DIST, path.endsWith('/') ? path + 'index.html' : path);
    if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(readFileSync(file));
  });
  return new Promise((r) => server.listen(PORT, r));
}
const stop = () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); });
await serve();

const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const errors = [];
async function open(ctx, { installed = false } = {}) {
  const page = await ctx.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.evaluateOnNewDocument((inst) => {
    try { localStorage.setItem('bt.test.parts', '1'); } catch { /* */ }   // parts as for a visitor (main.js testAll)
    if (inst) Object.defineProperty(navigator, 'standalone', { get: () => true });   // the home-screen app on an iPhone
  }, installed);
  await page.goto(URL, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__bt && navigator.serviceWorker.controller, { timeout: 30000 });
  return page;
}
const cached = (page) => page.evaluate(async () => (await (await caches.open('bt-data')).keys()).map((r) => new URL(r.url).pathname));
const settle = async (page) => {
  await page.waitForNetworkIdle({ idleTime: 800, timeout: 30000 }).catch(() => {});
  await page.waitForFunction(() => !window.__bt.parts.busy, { timeout: 30000 }).catch(() => {});
};
const loaded = (page) => page.evaluate(() => window.__bt.parts.loaded);
const theme = async (page, t) => {   // tap a theme chip in the open Tactics settings
  await page.waitForSelector(`#set-themes button[data-v="${t}"]`, { timeout: 10000 });
  await page.$eval(`#set-themes button[data-v="${t}"]`, (e) => e.click());
};
// how often rare-theme puzzles are picked, against their share of what is loaded
const rareShare = (page) => page.evaluate((n) => {
  const P = window.__bt.pool(6);
  const loaded = P.filter((p) => p.rare).length / P.length;
  let r = 0;
  for (let i = 0; i < n; i++) if (window.__bt.choose().p.rare) r++;
  return { loaded, picked: r / n };
}, 3000);

// ------------------------------------------------- 1. a visitor -----------
const ctx = await b.createBrowserContext();
let page = await open(ctx);
await settle(page);
check(count(ST) === 0 && count(ANY_PART) === 0, 'Home: no puzzles downloaded');
await page.evaluate(() => window.__bt.showTab('train'));
await page.waitForFunction(() => window.__bt.cur, { timeout: 30000 });
await settle(page);
check(count(ST) === 1 && count(ANY_PART) === 0, 'Visualisation tactics: the starter set only', `starter ${count(ST)}, parts ${count(ANY_PART)}`);
const n0 = await page.evaluate(() => window.__bt.parts.n);
check(n0 > 5000 && n0 < 8000, 'the starter set: 5,000 to 8,000 puzzles', String(n0));
await page.evaluate(() => window.__bt.tune('train'));
await wait(300);
check(/about [\d,]+ puzzles/.test(await page.$eval('#ss-count-train', (e) => e.textContent)), 'Settings count: an estimate ("about …")', await page.$eval('#ss-count-train', (e) => e.textContent));

// a theme with few puzzles near your rating in the starter set (but spread over all parts) → parts of
// the 1–10 pool until there are enough
await theme(page, 'zugzwang');
await page.waitForFunction(() => window.__bt.parts.loaded.vs >= 1, { timeout: 30000 }).catch(() => {});
await settle(page);
let L = await loaded(page);
check(L.vs >= 1 && count(PART('vs', 1)) === 1, 'filter "zugzwang": parts of the 1-10 pool fetched', JSON.stringify(L));
const first = (re) => order.findIndex((x) => re.test(x));
check(first(PART('vl')) < 0 || first(PART('vs')) < first(PART('vl')), 'the 1-10 pool first (6 hidden plies), then where the filter finds more', order.filter((x) => ANY_PART.test(x)).join(' '));
check((await cached(page)).some((p) => PART('vs', 1).test(p)), 'and kept in the offline copy');
await theme(page, 'zugzwang');   // off again
await settle(page);

// rare themes: all in part 1, so over-represented in what is loaded, but picked at their real share
const rs = await rareShare(page);
check(rs.loaded > 0.3, 'rare-theme puzzles are over-represented in what is loaded', rs.loaded.toFixed(3));
check(rs.picked > 0.08 && rs.picked < 0.22, 'but picked at about their real share (~15%)', rs.picked.toFixed(3));

// a rare theme: with part 1 of both pools in, all its puzzles are: no more parts, however few are left
await page.evaluate(() => (window.__bt.parts.loaded.vl ? null : window.__bt.morePuzzles('vl')));
await settle(page);
L = await loaded(page);
const parts0 = count(ANY_PART);
await theme(page, 'knightEndgame');
await settle(page);
for (let i = 0; i < 3; i++) { await page.evaluate(() => window.__bt.refill()); await settle(page); }
check(L.vl >= 1 && L.vs >= 1 && count(ANY_PART) === parts0, 'rare theme (all in part 1 of each pool): no more parts', `${JSON.stringify(L)} -> ${JSON.stringify(await loaded(page))}`);
const chip = await page.$eval('#set-themes button[data-v="knightEndgame"] small', (e) => e.textContent);
check(/^\d+$/.test(chip) && Number(chip) > 50, 'its theme count', chip);
await theme(page, 'knightEndgame');
await page.evaluate(() => window.__bt.tune('train', false));
await settle(page);

// ------------------------------------------- 2. reload: parts remembered ---
const before = { st: count(ST), parts: count(ANY_PART) };
L = await loaded(page);
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && window.__bt.cur, { timeout: 30000 });
await settle(page);
check(JSON.stringify(await loaded(page)) === JSON.stringify(L), 'reload: the same parts loaded again', JSON.stringify(await loaded(page)));
check(count(ST) === before.st && count(ANY_PART) === before.parts, 'from the offline copy: nothing downloaded', `starter +${count(ST) - before.st}, parts +${count(ANY_PART) - before.parts}`);

// ------------------------------------------------------- 3. Opening -------
const opBin = async (n) => {
  await page.evaluate(async (want) => {
    const el = document.getElementById('op-plies');
    for (let i = Number(el.min); i <= Number(el.max); i++) {
      el.value = i; el.dispatchEvent(new Event('input'));
      if (document.getElementById('op-plies-val').textContent.startsWith(`${want} plies`)) { el.dispatchEvent(new Event('change')); return; }
    }
  }, n);
  await wait(300);
};
await page.evaluate(() => window.__bt.showTab('opening'));
await page.waitForFunction(() => window.__bt.cur && window.__bt.cur.mode === 'opening', { timeout: 30000 });
await settle(page);   // (12 plies to start with: the 11–20 ply pool may refill already)
await opBin(14);
await settle(page);
const c14 = await page.$eval('#op-count', (e) => e.textContent);
check(/^about /.test(c14), 'Opening, 14 plies: an estimate', c14);
check(count(PART('ol')) === 0, 'the starter set has enough of them to begin with');
await page.evaluate(() => window.__bt.tune('train'));   // (the Opening settings: its own theme filter)
await theme(page, 'fork');
await page.evaluate(() => window.__bt.refill());
await settle(page);
check((await loaded(page)).ol >= 1 && count(PART('ol', 1)) === 1, 'with a theme filter its pool refills (part 1 of the 11-20 ply openings)', JSON.stringify(await loaded(page)));
await theme(page, 'fork');
await page.evaluate(() => window.__bt.tune('train', false));
const ol0 = count(PART('ol'));
await opBin(8);
await page.evaluate(() => window.__bt.refill());
await settle(page);
const c8 = await page.$eval('#op-count', (e) => e.textContent);
check(/^[\d,]+ puzzles of this length/.test(c8), 'Opening, 8 plies: an exact count (all in the starter set)', c8);
check(count(PART('ol')) === ol0, 'and no opening part downloaded for it');

// --------------------------------------------------------- 4. Blind storm ---
await page.evaluate(() => window.__bt.showTab('storm'));
await page.waitForFunction(() => window.__bt.runs.state.puzzle?.ready, { timeout: 15000 }).catch(() => {});
check(await page.evaluate(() => !!window.__bt.runs.state.puzzle?.ready), 'Blind storm: a run from what is loaded');
await page.evaluate(() => window.__bt.showTab('train'));

// --------------------------------------------------------- 5. offline -----
await stop();
await page.reload({ waitUntil: 'domcontentloaded' });
check(await page.waitForFunction(() => window.__bt && window.__bt.cur, { timeout: 15000 }).then(() => true, () => false), 'offline (server stopped): puzzles from the offline copy');
check(JSON.stringify(await loaded(page)) !== '{}' && (await loaded(page)).vs >= 1, 'with the parts fetched before', JSON.stringify(await loaded(page)));
await page.close();
await ctx.close();
await serve();

// ------------------------------------------------- 6. the installed app ----
const app0 = { st: count(ST), vs: count(PART('vs', 1)), vl: count(PART('vl', 1)), ol: count(PART('ol', 1)), more: count(PART('(vs|vl|ol)', '[2-9]')) };
const appCtx = await b.createBrowserContext();
page = await open(appCtx, { installed: true });
await page.waitForFunction(() => { const l = window.__bt.parts.loaded; return l.vs && l.vl && l.ol; }, { timeout: 60000 }).catch(() => {});
await settle(page);
check(await page.evaluate(() => window.__bt.tab) === 'home', 'installed app opens on Home');
check(count(ST) - app0.st === 1 && count(PART('vs', 1)) - app0.vs === 1 && count(PART('vl', 1)) - app0.vl === 1 && count(PART('ol', 1)) - app0.ol === 1,
  'installed app: the starter set and part 1 of every pool at start, once each', JSON.stringify(await loaded(page)));
const appCache = await cached(page);
check(['starter', 'vs-1', 'vl-1', 'ol-1'].every((x) => appCache.some((p) => p.startsWith(`/puzzles/${x}-`))), 'all kept for offline use');
await appCtx.close();

check(!errors.length, `no page errors${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
await b.close();
await stop();

// ---------------------------------- 7. the split tool: adding and removing ---
// a small puzzle file (the starter set's own rows) split in a scratch folder, then the same file with
// 1,300 new puzzles and 3 removed: old files stay as they were, the new ones come as new parts
const tmp = mkdtempSync(join(tmpdir(), 'vc-split-'));
const here = process.cwd();
try {
  const starter = readdirSync('dist/puzzles').find((f) => f.startsWith('starter-'));
  const src = JSON.parse(readFileSync(`dist/puzzles/${starter}`, 'utf8'));
  writeFileSync(join(tmp, 'in1.json'), JSON.stringify(src));
  process.chdir(tmp);
  const quiet = { log: () => {} };
  const m1 = split('in1.json', quiet);
  const files1 = Object.fromEntries(readdirSync('puzzles').map((f) => [f, readFileSync(join('puzzles', f), 'utf8')]));
  const id = src.fields.indexOf('id'), oc = src.fields.indexOf('openingOnly'), ply = src.fields.indexOf('ply'), hid = src.fields.indexOf('hidden');
  const extra = src.rows.slice(0, 1300).map((r, i) => { const x = r.slice(); x[id] = `new${i}`; return x; });
  const gone = src.rows.slice(-3).map((r) => r[id]);
  const src2 = { ...src, rows: [...src.rows.slice(0, -3), ...extra] };
  writeFileSync(join(tmp, 'in2.json'), JSON.stringify(src2));
  const m2 = split('in2.json', quiet);
  check(Object.entries(files1).every(([f, t]) => f === 'manifest.json' || (existsSync(join('puzzles', f)) && readFileSync(join('puzzles', f), 'utf8') === t)), 'split: the old files are unchanged');
  check(m2.starter.f === m1.starter.f && ['vs', 'vl', 'ol'].every((p) => m1.pools[p].parts.every((x, i) => m2.pools[p].parts[i].f === x.f)), 'split: the old parts keep their names');
  const added = Object.fromEntries(['vs', 'vl', 'os', 'ol'].map((p) => [p, m2.pools[p].parts.slice(m1.pools[p].parts.length)]));
  const want = (test) => extra.filter(test).length;
  check(added.vs.reduce((s, x) => s + x.n, 0) === want((r) => r[hid] && r[hid].split(' ').length <= 10)
    && added.vl.reduce((s, x) => s + x.n, 0) === want((r) => r[hid] && r[hid].split(' ').length > 10), 'split: new puzzles as new parts of their pools', JSON.stringify(Object.fromEntries(Object.entries(added).map(([p, x]) => [p, x.map((y) => y.n)]))));
  check(added.os.length > 0 && added.os.every((x) => x.eager) && added.os.reduce((s, x) => s + x.n, 0) === want((r) => r[oc] > 0 && r[ply] <= 10), 'split: new short openings in an eager part (everyone gets them)');
  check(JSON.stringify(m2.removed) === JSON.stringify(gone.slice().sort()), 'split: removed puzzles listed in the index', m2.removed.join(','));
  const m3 = split('in2.json', quiet);
  check(JSON.stringify(m3.pools) === JSON.stringify(m2.pools), 'split: run again with the same file, nothing changes');
} finally { process.chdir(here); rmSync(tmp, { recursive: true, force: true }); }

console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
