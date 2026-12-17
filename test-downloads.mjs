// What a visitor downloads, counted on the server: the puzzles' starter set only when a puzzle page
// needs it and only once (the page keeps it in the offline copy), Stockfish only when it is first used,
// both kept after a code update and working offline; the installed app gets both (and a part of every
// pool) at start; old results get their themes and RD from the puzzles once (every part).
// Refills and parts in detail: test-parts.mjs.
// Serves dist/ itself (on :8767, so it can count requests and stop to play "offline").
//   node test-downloads.mjs
import puppeteer from 'puppeteer-core';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';

const PORT = 8767, URL = `http://localhost:${PORT}/`, DIST = new globalThis.URL('./dist/', import.meta.url).pathname;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) fails++; };

// --------------------------------------------------------------- server ---
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.wasm': 'application/wasm', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const hits = new Map();
const count = (re) => [...hits].filter(([p]) => re.test(p)).reduce((s, [, n]) => s + n, 0);
const PZ = /^\/puzzles\/starter-[0-9a-f]+\.json$/, PARTS = /^\/puzzles\/(vs|vl|os|ol)-\d+-[0-9a-f]+\.json$/, SF = /^\/stockfish-19-lite-single\.wasm$/;
// dist/_headers as statichost.eu applies it: a path (with * wildcards), then its headers indented
const rules = [];
for (const line of readFileSync(join(DIST, '_headers'), 'utf8').split('\n')) {
  if (/^\S/.test(line)) rules.push({ re: new RegExp(`^${line.trim().replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`), h: {} });
  else if (line.trim() && rules.length) { const [k, ...v] = line.trim().split(':'); rules.at(-1).h[k.trim()] = v.join(':').trim(); }
}
const headersFor = (path) => Object.assign({ 'Cache-Control': 'no-cache' }, ...rules.filter((r) => r.re.test(path)).map((r) => r.h));
let server = null;
function serve() {
  server = createServer((req, res) => {
    const path = decodeURIComponent(new globalThis.URL(req.url, URL).pathname);
    hits.set(path, (hits.get(path) || 0) + 1);
    const file = join(DIST, path.endsWith('/') ? path + 'index.html' : path);
    if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', ...headersFor(path) });
    res.end(readFileSync(file));
  });
  return new Promise((r) => server.listen(PORT, r));
}
const stop = () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); });
await serve();

// jsDelivr is made unreachable here, so Stockfish comes from this server, where it is counted (where the
// CDN can be reached, e.g. on GitHub, the app would take it from there: src/cdn.js, test-cdn.mjs)
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new',
  args: ['--no-sandbox', '--host-resolver-rules=MAP cdn.jsdelivr.net ~NOTFOUND', '--no-proxy-server'] });
const errors = [];
async function open(ctx, { tab = null, installed = false, progress = null } = {}) {
  const page = await ctx.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.evaluateOnNewDocument((t, inst, p) => {
    try {
      localStorage.setItem('bt.test.parts', '1');   // parts as for a visitor, not all at once (main.js testAll)
      if (t && !sessionStorage.getItem('seeded')) { localStorage.setItem('bt.v1.tab', t); sessionStorage.setItem('seeded', '1'); }
      if (p && !localStorage.getItem('bt.v1.progress')) localStorage.setItem('bt.v1.progress', JSON.stringify(p));
    } catch { /* */ }
    if (inst) Object.defineProperty(navigator, 'standalone', { get: () => true });   // as the home-screen app on an iPhone
  }, tab, installed, progress);
  await page.goto(URL, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__bt && navigator.serviceWorker.controller, { timeout: 30000 });
  return page;
}
const cached = (page) => page.evaluate(async () => (await (await caches.open('bt-data')).keys()).map((r) => new URL(r.url).pathname));
const settle = async (page) => { await page.waitForNetworkIdle({ idleTime: 800, timeout: 30000 }).catch(() => {}); };
// finish the puzzle on (type the solution), then the Stockfish switch is under the board
async function solve(page) {
  await page.waitForFunction(() => window.__bt.cur && !window.__bt.cur.busy, { timeout: 60000 });
  const sol = await page.evaluate(() => window.__bt.cur.p.ss.split(' '));
  for (let i = 0; i < sol.length; i += 2) {
    await page.$eval('#move-in', (e) => { e.value = ''; e.focus(); }); await page.type('#move-in', sol[i]); await page.keyboard.press('Enter'); await wait(450);
  }
  await page.waitForFunction(() => window.__bt.cur.done && !document.getElementById('pz-an').hidden, { timeout: 10000 });
}
// (the puzzle's last position is often mate, with nothing to search: Stockfish looks at its start)
const stockfishAnswers = async (page) => {
  await page.click('#rv-first'); await wait(200);
  return page.waitForFunction(() => document.querySelector('#pz-an .an-pv'), { timeout: 60000 }).then(() => true, () => false);
};

// ------------------------------------------------------ 1. a first visit ---
const ctx = await b.createBrowserContext();
let page = await open(ctx);
await settle(page);
check(await page.evaluate(() => window.__bt.tab) === 'home', 'first visit opens on Home');
check(count(PZ) === 0, 'Home: the puzzle file is not downloaded', `${count(PZ)} requests`);
check(count(SF) === 0, 'Home: Stockfish is not downloaded', `${count(SF)} requests`);
check(!(await cached(page)).some((p) => PZ.test(p) || SF.test(p)), 'the offline copy holds neither yet');
// endgames, games, drills, stats and settings don't need the puzzles either
for (const t of ['stats', 'settings', 'drills', 'home']) { await page.evaluate((x) => window.__bt.showTab(x), t); await wait(200); }
await settle(page);
check(count(PZ) === 0, 'Stats, Settings, drills: still no puzzle file');

// ------------------------------------------------------- 2. Tactics -------
await page.evaluate(() => window.__bt.showTab('train'));
await page.waitForFunction(() => window.__bt.cur, { timeout: 60000 });
await settle(page);
check(count(PZ) === 1, 'Tactics: the puzzle file is downloaded once', `${count(PZ)} requests`);
check((await cached(page)).some((p) => PZ.test(p)), 'the page put it in the offline copy');
await page.evaluate(() => window.__bt.showTab('opening')); await wait(300);
await page.evaluate(() => window.__bt.showTab('storm'));
await page.waitForFunction(() => window.__bt.runs.state.puzzle?.ready, { timeout: 10000 });
check(count(PZ) === 1, 'Opening and Blind storm use the same download');
check(count(PARTS) === 0, 'and no pool part yet (the starter set is enough)', [...hits.keys()].filter((p) => PARTS.test(p)).join(', '));
await page.evaluate(() => window.__bt.showTab('train'));

// --------------------------------------------- 3. reload: from the copy ---
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()), { timeout: 30000 });
await settle(page);
check(count(PZ) === 1, 'reload on Tactics: no new download', `${count(PZ)} requests`);

// ---------------------------------------- 4. Stockfish on first use -------
await solve(page);
check(count(SF) === 0, 'puzzle done, switch off: Stockfish still not downloaded');
check(await page.$eval('#pz-an .an-on', (e) => !e.checked), 'the Stockfish switch is off by default');
await page.click('#pz-an .an-switch');
check(await stockfishAnswers(page), 'switched on: Stockfish answers');
await settle(page);
check(count(SF) === 1, 'Stockfish downloaded once, when switched on', `${count(SF)} requests`);
check((await cached(page)).some((p) => SF.test(p)), 'Stockfish kept in the offline copy');
check(await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.settings')).engineOn) === true, 'the switch stays on');

// ------------------------------------- 5. reload: switch on, from copy ----
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()), { timeout: 30000 });
await solve(page);
check(await page.$eval('#pz-an .an-on', (e) => e.checked), 'after a reload the switch is still on');
check(await stockfishAnswers(page), 'Stockfish answers at once');
check(count(SF) === 1 && count(PZ) === 1, 'no new downloads', `puzzles ${count(PZ)}, Stockfish ${count(SF)}`);

// ------------------------------- 6. a code update keeps both, no new GET ---
const swPath = join(DIST, 'sw.js'), orig = readFileSync(swPath, 'utf8');
writeFileSync(swPath, orig.replace(/bt-shell-\d+/, 'bt-shell-99990101000000'));
try {
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()));
  await page.waitForFunction(async () => (await caches.keys()).includes('bt-shell-99990101000000'), { timeout: 30000 });
  await wait(500);
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()), { timeout: 30000 });
  await settle(page);
  const keys = await page.evaluate(() => caches.keys()), c = await cached(page);
  check(keys.includes('bt-shell-99990101000000') && c.some((p) => PZ.test(p)) && c.some((p) => SF.test(p)), 'after a code update both are still kept', keys.join(', '));
  check(count(PZ) === 1 && count(SF) === 1, 'and nothing was downloaded again', `puzzles ${count(PZ)}, Stockfish ${count(SF)}`);
} finally { writeFileSync(swPath, orig); }

// --------------------------------------------------------- 7. offline -----
await stop();
await page.reload({ waitUntil: 'domcontentloaded' });
check(await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()), { timeout: 15000 }).then(() => true, () => false), 'offline (server stopped): puzzles load');
await solve(page);
check(await stockfishAnswers(page), 'offline: Stockfish works');
await page.close();
await serve();

// ------------------------------------------- 8. the installed app ---------
const before = { pz: count(PZ), sf: count(SF) };
const appCtx = await b.createBrowserContext();
page = await open(appCtx, { installed: true });
await page.waitForFunction(async () => { const k = (await (await caches.open('bt-data')).keys()).map((r) => r.url); return k.some((u) => /puzzles\/starter-/.test(u)) && k.some((u) => /stockfish/.test(u)); }, { timeout: 60000 }).catch(() => {});
await settle(page);
const appCache = await cached(page);
check(await page.evaluate(() => window.__bt.tab) === 'home', 'installed app opens on Home');
check(appCache.some((p) => PZ.test(p)) && appCache.some((p) => SF.test(p)), 'installed app: puzzles and Stockfish kept for offline at start', appCache.join(', '));
check(['vs', 'vl', 'ol'].every((x) => appCache.some((p) => p.startsWith(`/puzzles/${x}-1-`))), 'installed app: part 1 of every pool kept too');
check(count(PZ) - before.pz === 1 && count(SF) - before.sf === 1, 'each downloaded once', `puzzles +${count(PZ) - before.pz}, Stockfish +${count(SF) - before.sf}`);
await page.evaluate(() => window.__bt.showTab('train'));
await page.waitForFunction(() => window.__bt.cur, { timeout: 10000 });
check(count(PZ) - before.pz === 1, 'installed app, Tactics: no second download');
await appCtx.close();

// -------------------------------------------- 9. endgames: Stockfish ------
const egCtx = await b.createBrowserContext();
const sf0 = count(SF), pz0 = count(PZ);
page = await open(egCtx, { tab: 'endgames' });
await page.evaluate(() => window.__bt.egNew()); await wait(400);
await page.waitForFunction(() => window.__bt.eg && window.__bt.eg.ch, { timeout: 10000 });
const san = await page.evaluate(() => window.__bt.eg.ch.moves()[0]);
await page.type('#eg-move', san); await page.keyboard.press('Enter');
check(await page.waitForFunction(() => window.__bt.eg.done || window.__bt.eg.san.length >= 2, { timeout: 60000 }).then(() => true, () => false), 'endgame: Stockfish answers the first move');
await settle(page);
check(count(SF) - sf0 === 1 && count(PZ) - pz0 === 0, 'endgame: Stockfish downloaded once, no puzzle file', `Stockfish +${count(SF) - sf0}, puzzles +${count(PZ) - pz0}`);
check(await page.$eval('#eg-note', (e) => e.textContent !== 'Loading Stockfish…'), 'no "Loading Stockfish…" left over');
await egCtx.close();

// --------------------------------- 10. old results: upgraded once --------
const pzFile = [...hits.keys()].find((p) => PZ.test(p));   // (a starter-set puzzle)
const sample = JSON.parse(readFileSync(join(DIST, pzFile), 'utf8'));
const idCol = sample.fields.indexOf('id'), oldId = sample.rows[0][idCol];
const old = { v: 2, ratings: {}, attempts: [{ u: 'old1', id: oldId, h: '6', ok: true, t: Date.now() - 864e5, d: 5, pr: 1500 }] };
const upCtx = await b.createBrowserContext();
const pz1 = count(PZ);
page = await open(upCtx, { progress: old });
await page.waitForFunction(() => { const p = JSON.parse(localStorage.getItem('bt.v1.progress')); return p.attempts[0].th && p.attempts[0].prd; }, { timeout: 60000 }).catch(() => {});
const up = await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.progress')).attempts[0]);
check(Array.isArray(up.th) && up.th.length > 0 && up.prd > 0, 'old result (no themes, no RD): filled in from the puzzle file', JSON.stringify({ th: up.th, prd: up.prd }));
check(count(PZ) - pz1 === 1, 'which was downloaded for it on Home (with every part)');
await page.reload({ waitUntil: 'networkidle0' });
await settle(page);
check(await page.evaluate(() => !window.__bt.cur), 'next visit on Home: no puzzles loaded again');
await upCtx.close();

// ------------------- 11. no offline copy (inside another app): the browser keeps it ---
const pzName = [...hits.keys()].find((p) => PZ.test(p));
check(/immutable/.test(headersFor(pzName)['Cache-Control']) && headersFor('/app.js')['Cache-Control'] === 'no-cache'
  && headersFor('/stockfish-19-lite-single.wasm')['Cache-Control'] === 'no-cache', '_headers: only the puzzle file is kept for good', headersFor(pzName)['Cache-Control']);
const frameSrv = createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'text/html' }); r.end(`<iframe src="${URL}" width="1200" height="800"></iframe>`); });
await new Promise((r) => frameSrv.listen(PORT + 2, r));
const fCtx = b.defaultBrowserContext();   // (a private context keeps its HTTP cache in memory, too small for this file)
const host = await fCtx.newPage();
host.on('pageerror', (e) => errors.push(String(e)));
const inFrame = async () => { await host.goto(`http://localhost:${PORT + 2}/`, { waitUntil: 'networkidle0' }); return host.frames().find((x) => x.url().startsWith(URL)); };
const pz2 = count(PZ);
let fr = await inFrame();
await fr.waitForFunction(() => window.__bt);
await fr.evaluate(() => window.__bt.showTab('train'));
await fr.waitForFunction(() => window.__bt.cur, { timeout: 60000 });
check(await fr.evaluate(() => !navigator.serviceWorker?.controller), 'in a frame: no offline copy');
fr = await inFrame();
await fr.waitForFunction(() => window.__bt && window.__bt.cur, { timeout: 60000 });
check(count(PZ) - pz2 === 1, 'in a frame: opened twice, downloaded once (the browser kept it)', `+${count(PZ) - pz2}`);
await host.close(); frameSrv.close();

check(!errors.length, `no page errors${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
await b.close();
await stop();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
