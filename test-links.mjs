// Links to one page or drill (src/links.js): visuallychess.org/install, /knight-moves … open the app on
// that page, on a first visit too (with that page's guide). dist/ has a copy of index.html per link
// name; this test serves dist/ itself the way statichost and GitHub Pages do (/install from
// install.html), at the top (the live site) and under /visuallychess/ (the beta). Also: other spellings
// and old #names open their page and the address shows its own name, never a #; the address bar
// follows you around without new history entries, Home is the bare folder; a #name pasted into an
// open tab goes there; an address without a name opens the page used last; ?test=1 keeps the path; a
// link to Stats closes to Home, not to an old trail; offline, the installed app answers a link with
// its stored index.html; in a frame (the claude.ai preview) the address is left alone.
//   node test-links.mjs   (serves dist/ on :8779 itself)
import puppeteer from 'puppeteer-core';
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { LINK_FILES } from './src/links.js';

const PORT = 8779, ORIGIN = `http://localhost:${PORT}`, DIST = new globalThis.URL('./dist/', import.meta.url).pathname;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream', '.txt': 'text/plain' };
const hits = [];
let down = false;   // the site can't be reached (offline)
// like statichost / GitHub Pages: the file itself, a folder's index.html, else name.html; else 404
const server = createServer((req, res) => {
  if (down) { req.socket.destroy(); return; }
  let path = decodeURIComponent(new globalThis.URL(req.url, ORIGIN).pathname);
  hits.push(path);
  if (path.startsWith('/visuallychess/')) path = path.slice('/visuallychess'.length);   // the beta's folder on GitHub Pages
  else if (path === '/visuallychess') { res.writeHead(301, { Location: '/visuallychess/' }); res.end(); return; }
  let file = join(DIST, path.endsWith('/') ? path + 'index.html' : path);
  if (!existsSync(file) && existsSync(file + '.html')) file += '.html';
  if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(PORT, r));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };

// ---- dist: a copy of index.html per link name, none for names taken by pages of their own
const index = readFileSync(join(DIST, 'index.html'));
check(LINK_FILES.every((n) => existsSync(join(DIST, `${n}.html`)) && readFileSync(join(DIST, `${n}.html`)).equals(index)), `dist has ${LINK_FILES.length} link copies, each the same as index.html`);
check(!LINK_FILES.includes('statistics') && readFileSync(join(DIST, 'statistics.html'), 'utf8').includes('Usage'), '/statistics is the private usage page (the app\'s Stats is /stats)');
check(readFileSync(join(DIST, 'sw.js'), 'utf8').includes('"knight-moves"'), 'the offline copy knows the link names');

const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const errors = [];

// a new browser profile (nothing stored unless `before`), opened at `path` (from the top of this server)
async function visit(path, { before = null, visitor = false, width = 1280, sw = false } = {}) {
  const ctx = await b.createBrowserContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|ERR_FAILED|ERR_INTERNET_DISCONNECTED|status of 404/.test(m.text())) errors.push(m.text()); });
  if (before) await page.evaluateOnNewDocument((st) => { if (!sessionStorage.getItem('seeded')) { for (const [k, v] of Object.entries(st)) localStorage.setItem(k, v); sessionStorage.setItem('seeded', '1'); } }, before);
  if (visitor) await page.evaluateOnNewDocument(() => { Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false, configurable: true }); });
  await page.setViewport({ width, height: 900 });
  const res = await page.goto(ORIGIN + path, { waitUntil: 'networkidle0' });
  await page.waitForFunction((s) => window.__bt && window.__bt.tab && (!s || navigator.serviceWorker.controller), { timeout: 30000 }, sw);
  await wait(150);
  return { page, ctx, status: res.status() };
}
const tab = (page) => page.evaluate(() => window.__bt.tab);
const path = (page) => page.evaluate(() => location.pathname + location.search + location.hash);
const shown = (page) => page.evaluate(() => [...document.querySelectorAll('.pane')].filter((p) => !p.hidden).map((p) => p.id).join(','));
const drill = (page) => page.$eval('#dr-name', (e) => e.textContent);
const styled = (page) => page.evaluate(() => getComputedStyle(document.querySelector('.tabs')).display !== 'inline' && !!document.querySelector('link[rel=stylesheet]')?.sheet);

// ---- every page's link, in a fresh profile: served (200), the right page, its files load, the address stays
const PAGES = [['about', 'about', 'pane-about'], ['install', 'install', 'pane-install'], ['feedback', 'feedback', 'pane-feedback'],
  ['visualisation-tactics', 'train', 'pane-train'], ['opening-visualisation', 'opening', 'pane-train'], ['blind-tactics', 'blind', 'pane-train'],
  ['blind-storm', 'storm', 'pane-runs'], ['blind-streak', 'streak', 'pane-runs'], ['endgames', 'endgames', 'pane-endgames'],
  ['games', 'games', 'pane-games'], ['memorisation', 'memo', 'pane-memo'], ['stats', 'stats', 'pane-stats'], ['settings', 'settings', 'pane-settings']];
for (const [n, t, pane] of PAGES) {
  const { page, ctx, status } = await visit('/' + n);
  check(status === 200 && await tab(page) === t && await shown(page) === pane && await path(page) === '/' + n && await styled(page),
    `/${n} opens ${t}`, `${status} ${await tab(page)} ${await shown(page)} ${await path(page)}`);
  if (n === 'feedback') check(await page.evaluate(() => window.scrollY) === 0, '/feedback: at the top');
  if (n === 'blind-tactics') check(await page.evaluate(() => document.querySelector('.tabs [data-tab="blind"]').getAttribute('aria-selected')) === 'true', '/blind-tactics marks the Blind tactics tab');
  await ctx.close();
}
const DRILLS = [['coordinates', 'Coordinates'], ['square-colours', 'Square colours'], ['diagonals', 'Diagonals'], ['bishop-moves', 'Bishop moves'], ['knight-moves', 'Knight moves']];
for (const [n, name] of DRILLS) {
  const { page, ctx, status } = await visit('/' + n);
  check(status === 200 && await tab(page) === 'drills' && await drill(page) === name && await path(page) === '/' + n, `/${n} opens the drill ${name}`, `${await tab(page)} ${await drill(page)} ${await path(page)}`);
  await ctx.close();
}

// ---- the beta: the same under /visuallychess/
{
  const { page, ctx, status } = await visit('/visuallychess/knight-moves');
  check(status === 200 && await tab(page) === 'drills' && await drill(page) === 'Knight moves' && await styled(page), 'beta: /visuallychess/knight-moves opens Knight moves, styled', await path(page));
  await page.click('#more-btn'); await wait(200);
  await page.click('#more-menu [data-drill="diag"]'); await wait(300);
  check(await path(page) === '/visuallychess/diagonals', 'beta: More → Diagonals: /visuallychess/diagonals', await path(page));
  await page.click('.brand'); await wait(300);
  check(await path(page) === '/visuallychess/', 'beta: Home is /visuallychess/', await path(page));
  await page.evaluate(() => window.__bt.showTab('install')); await wait(200);
  await page.reload({ waitUntil: 'networkidle0' }); await page.waitForFunction(() => window.__bt && window.__bt.tab); await wait(150);
  check(await tab(page) === 'install' && await path(page) === '/visuallychess/install', 'beta: reload of /visuallychess/install: the same page');
  await ctx.close();
}

// ---- other spellings, file names and old #names: the address then shows the page's own name
for (const [p, t, d, own] of [['/square-colors', 'drills', 'Square colours', '/square-colours'], ['/memorization', 'memo', null, '/memorisation'],
  ['/visualization-tactics', 'train', null, '/visualisation-tactics'], ['/install.html', 'install', null, '/install'],
  ['/#knight-moves', 'drills', 'Knight moves', '/knight-moves'], ['/#Square_Colors', 'drills', 'Square colours', '/square-colours'],
  ['/#train', 'train', null, '/visualisation-tactics'], ['/#maia', 'games', null, '/games'], ['/#stats', 'stats', null, '/stats'], ['/stats.html', 'stats', null, '/stats']]) {
  const { page, ctx } = await visit(p);
  check(await tab(page) === t && (!d || await drill(page) === d) && await path(page) === own, `${p} opens ${t}${d ? ` (${d})` : ''}, address ${own}`, `${await tab(page)} ${await path(page)}`);
  await ctx.close();
}

// ---- a link wins over the page used last; without one (or with a # that names nothing) the last page opens
{
  const { page, ctx } = await visit('/install', { before: { 'bt.v1.tab': 'endgames' } });
  check(await tab(page) === 'install', 'a link wins over the page used last');
  await ctx.close();
}
{
  const { page, ctx } = await visit('/', { before: { 'bt.v1.tab': 'endgames' } });
  check(await tab(page) === 'endgames' && await path(page) === '/endgames', 'no name: the page used last, and the address shows its link', await path(page));
  await ctx.close();
}
{
  const { page, ctx } = await visit('/#nonsense', { before: { 'bt.v1.tab': 'games' } });
  check(await tab(page) === 'games' && await path(page) === '/games', 'a # that names no page: the page used last, no # left', await path(page));
  await ctx.close();
}
{
  const { page, ctx } = await visit('/');
  check(await tab(page) === 'home' && await path(page) === '/', 'first visit without a link: Home, the bare address', await path(page));
  await ctx.close();
}
{
  const { page, ctx } = await visit('/about?test=0');
  check(await tab(page) === 'about' && await path(page) === '/about', '?test=… is taken out of the address, the path stays', await path(page));
  await ctx.close();
}
{
  const { page, ctx } = await visit('/index.html');
  check(await tab(page) === 'home' && await path(page) === '/', '/index.html: Home, shown as the bare address', await path(page));
  await ctx.close();
}

// ---- the address bar follows you, without new history entries
{
  const { page, ctx } = await visit('/');
  const len0 = await page.evaluate(() => history.length);
  await page.click('#more-btn'); await wait(200);
  await page.click('#more-menu [data-drill="diag"]'); await wait(300);
  check(await path(page) === '/diagonals', 'More → Diagonals: /diagonals', await path(page));
  await page.click('#more-btn'); await wait(200);
  await page.click('#more-menu [data-drill="knight"]'); await wait(300);
  check(await path(page) === '/knight-moves', 'More → Knight moves (from Diagonals): /knight-moves', await path(page));
  await page.click('#more-btn'); await wait(200);
  await page.click('#more-menu [data-memo]'); await wait(300);
  check(await path(page) === '/memorisation', 'More → Memorisation: /memorisation', await path(page));
  await page.click('.tabs [data-tab="settings"]'); await wait(300);
  check(await path(page) === '/settings', 'Settings: /settings');
  await page.click('.tabs [data-tab="settings"]'); await wait(300);
  check(await tab(page) === 'memo' && await path(page) === '/memorisation', 'Settings icon again: back, and the address too', await path(page));
  await page.click('.tabs [data-tab="stats"]'); await wait(300);
  check(await path(page) === '/stats', 'Stats: /stats');
  await page.click('.brand'); await wait(300);
  check(await tab(page) === 'home' && await path(page) === '/', 'Home: the bare address', await path(page));
  await page.$eval('#pane-home [data-drill="bishop"]', (e) => e.click()); await wait(300);
  check(await tab(page) === 'drills' && await path(page) === '/bishop-moves', 'Home card → Bishop moves: /bishop-moves');
  await page.$eval('#pane-home [data-go="install"]', (e) => e.click()); await wait(300);
  check(await path(page) === '/install', 'Home → How to install: /install');
  check(await page.evaluate(() => history.length) === len0, 'no new history entries: the back button still leaves the site', `${len0} -> ${await page.evaluate(() => history.length)}`);
  // a #name typed into this tab's address bar (no reload: hashchange)
  await page.evaluate(() => { location.hash = '#blind-storm'; }); await wait(400);
  check(await tab(page) === 'storm' && await path(page) === '/blind-storm', 'a #name pasted into the open tab: Blind storm, shown as /blind-storm', await path(page));
  await page.evaluate(() => { location.hash = '#nonsense'; }); await wait(300);
  check(await tab(page) === 'storm', 'a # that names nothing: stays where it is');
  // reload keeps the page
  await page.evaluate(() => window.__bt.showTab('endgames')); await wait(200);
  await page.reload({ waitUntil: 'networkidle0' }); await page.waitForFunction(() => window.__bt && window.__bt.tab); await wait(150);
  check(await tab(page) === 'endgames' && await path(page) === '/endgames', 'reload: same page');
  await ctx.close();
}

// ---- a link to Stats closes to Home, not to the pages of an earlier visit
{
  const { page, ctx } = await visit('/stats', { before: { 'bt.v1.tab': 'settings', 'bt.v1.back': '["memo"]' } });
  check(await tab(page) === 'stats', '/stats opens Stats');
  await page.click('.tabs [data-tab="stats"]'); await wait(300);
  check(await tab(page) === 'home', '…and its icon closes it to Home', await tab(page));
  await ctx.close();
}
{
  const { page, ctx } = await visit('/settings', { before: { 'bt.v1.tab': 'settings', 'bt.v1.back': '["memo"]' } });
  await page.click('.tabs [data-tab="settings"]'); await wait(300);
  check(await tab(page) === 'memo', 'a link to the page used last keeps its trail (Settings closes to Memorisation)', await tab(page));
  await ctx.close();
}

// ---- a first visit through a link: that page's guide
{
  const { page, ctx } = await visit('/knight-moves', { visitor: true });
  check(await page.$eval('#guide-pop', (e) => !e.hidden) && await page.evaluate(() => window.__bt.guide.openKey) === 'drills', 'first visit by a link: the page guide opens', await page.evaluate(() => window.__bt.guide.openKey));
  await ctx.close();
}
// ---- phone size: a link works the same
{
  const { page, ctx } = await visit('/blind-streak', { width: 390 });
  check(await tab(page) === 'streak' && await path(page) === '/blind-streak', 'phone: /blind-streak opens Blind streak');
  await ctx.close();
}

// ---- offline (the installed app): a link is answered with the stored index.html; /statistics is not
// (the site goes down rather than the page offline: Chrome's offline mode leaves the service worker online)
{
  const { page, ctx } = await visit('/', { sw: true });
  await page.waitForFunction(async () => !!(await caches.keys()).find((k) => k.startsWith('bt-shell-')), { timeout: 30000 });
  await page.waitForNetworkIdle({ idleTime: 800, timeout: 60000 }).catch(() => {});
  down = true;
  await page.goto(ORIGIN + '/knight-moves', { waitUntil: 'load' }); await page.waitForFunction(() => window.__bt && window.__bt.tab, { timeout: 15000 }); await wait(200);
  check(await tab(page) === 'drills' && await drill(page) === 'Knight moves' && await styled(page) && await path(page) === '/knight-moves', 'offline: /knight-moves opens Knight moves from the stored copy', await path(page));
  await page.goto(ORIGIN + '/visualisation-tactics', { waitUntil: 'load' }); await page.waitForFunction(() => window.__bt && window.__bt.tab, { timeout: 15000 }); await wait(200);
  check(await tab(page) === 'train', 'offline: /visualisation-tactics opens Visualisation tactics');
  down = false;
  await page.goto(ORIGIN + '/statistics', { waitUntil: 'load' }); await wait(300);
  check(await page.evaluate(() => !window.__bt && /Usage/.test(document.title)), '/statistics is the usage page, not the app', await page.title());
  await ctx.close();
}

// ---- in a frame (the claude.ai preview): the address is left alone; a #name still opens its page
{
  const ctx = await b.createBrowserContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewport({ width: 1280, height: 900 });
  await page.setContent(`<iframe id="f" src="${ORIGIN}/index.html#about" style="width:1200px;height:850px"></iframe>`);
  await wait(300);
  const f = page.frames().find((x) => x.url().startsWith(ORIGIN));
  await f.waitForFunction(() => window.__bt && window.__bt.tab);
  await wait(200);
  const fp = () => f.evaluate(() => location.pathname + location.hash);
  check(await f.evaluate(() => window.__bt.tab) === 'about' && await fp() === '/index.html#about', 'in a frame: #about opens About, the address stays', await fp());
  await f.evaluate(() => window.__bt.showTab('settings')); await wait(200);
  check(await f.evaluate(() => window.__bt.tab) === 'settings' && await fp() === '/index.html#about', 'in a frame: other pages leave the address alone', await fp());
  await ctx.close();
}

check(errors.length === 0, 'no page errors', errors.slice(0, 3).join(' | '));
await b.close();
server.close();
console.log(failures ? `\n${failures} FAILED` : '\nALL PASS');
process.exit(failures ? 1 : 0);
