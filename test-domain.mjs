// The move to visuallychess.org (src/address.js, src/redirect.js, main.js movedNotice): other names of the
// app go there at once; the old address goes there at once when nothing is stored, and otherwise says
// "visuallychess has moved" with a backup button (and how a Lichess login brings results back), until
// "Stay here for now" (this tab only). visuallychess.org itself and other hosts are left alone.
// Needs a built dist/ (no server: the browser's requests to these hosts are answered from dist/ here).
//   node test-domain.mjs
import puppeteer from 'puppeteer-core';
import { readFileSync, existsSync } from 'node:fs';
import { extname } from 'node:path';
import { addressKind, homeUrl, leaveFor, HOME } from './src/address.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };

// ---- the address rules on their own
check(addressKind('visuallychess.org') === 'home' && addressKind('VisuallyChess.org.') === 'home', 'visuallychess.org is home (any case, trailing dot)');
check(addressKind('visuallychess.statichost.page') === 'old', 'the statichost address is the old one');
check(['www.visuallychess.org', 'visuallychess.com', 'www.visuallychess.com', 'visualychess.org'].every((h) => addressKind(h) === 'alias'), 'www, .com and the typo are aliases');
check(['localhost', '127.0.0.1', 'claude.ai', 'example.claudeusercontent.com', 'visualchess.com', 'evil-visuallychess.com'].every((h) => addressKind(h) === 'other'),
  'other hosts (local, previews, look-alikes) are left alone');
check(homeUrl({ pathname: '/lichess-login.html', search: '?a=1', hash: '#x' }) === `https://${HOME}/lichess-login.html?a=1#x`, 'the same page, query and hash on visuallychess.org');
check(leaveFor({ hostname: 'www.visuallychess.org', pathname: '/', search: '', hash: '' }) === `https://${HOME}/`, 'an alias always leaves');
check(leaveFor({ hostname: 'visuallychess.org', pathname: '/', search: '', hash: '' }) === null && leaveFor({ hostname: 'localhost', pathname: '/', search: '', hash: '' }) === null,
  'home and other hosts stay');

// ---- in the browser: every host is answered from dist/
const HOSTS = new Set([HOME, 'www.visuallychess.org', 'visuallychess.com', 'www.visuallychess.com', 'visuallychess.statichost.page']);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };
const seen = [];   // [host, path] of every page request
let syncHangs = false;   // true: requests to the sync server get no answer (a sync that is still running)
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const errors = [];
async function newPage(ctx, { standalone = false } = {}) {
  const page = await ctx.newPage(); await page.setViewport({ width: 1100, height: 850 });
  // no offline copy here (its requests would bypass this page's answers)
  await page.evaluateOnNewDocument(() => { delete Navigator.prototype.serviceWorker; });
  if (standalone) await page.evaluateOnNewDocument(() => Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true }));
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.setRequestInterception(true);
  page.on('request', async (req) => {
    const u = new URL(req.url());
    if (u.hostname === 'lichess.org' && u.pathname === '/api/account') {
      return req.respond({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ id: 'tester', username: 'Tester' }) });
    }
    if (syncHangs && u.hostname.endsWith('.scw.cloud')) return;   // left pending
    if (!HOSTS.has(u.hostname)) return req.respond({ status: 503, headers: { 'access-control-allow-origin': '*' }, body: 'offline in this test' });
    if (req.resourceType() === 'document') seen.push([u.hostname, u.pathname]);
    if (u.pathname === '/seed.html') return req.respond({ status: 200, contentType: 'text/html', body: '<!DOCTYPE html><title>seed</title>' });
    let f = `dist${u.pathname === '/' ? '/index.html' : u.pathname}`;
    if (!existsSync(f) && existsSync(`${f}.html`)) f += '.html';   // /about from about.html, as statichost does (src/links.js)
    if (!existsSync(f)) return req.respond({ status: 404, body: 'not found' });
    req.respond({ status: 200, contentType: TYPES[extname(f)] || 'application/octet-stream', body: readFileSync(f) });
  });
  return page;
}
const landed = async (page, host) => { await page.waitForFunction((h) => location.hostname === h, { timeout: 15000 }, host).catch(() => {}); return new URL(page.url()); };
const started = (page) => page.waitForFunction(() => !!window.__bt, { timeout: 30000 }).then(() => true).catch(() => false);
const visible = (page, sel) => page.$eval(sel, (e) => !e.hidden && !!(e.offsetWidth || e.offsetHeight)).catch(() => false);
/** Store things on a host first (a page there that is not the app, so nothing redirects). */
async function seed(page, host, items) {
  await page.goto(`https://${host}/seed.html`);
  await page.evaluate((it) => { for (const [k, v] of Object.entries(it)) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); }, items);
}
const DRILL = { v: 2, drills: [{ u: 'seed-d1', d: 'coords', s: 17, t: Date.now() - 86400e3 }] };

// aliases: straight to visuallychess.org, same page, query and hash, before the app starts there
for (const host of ['www.visuallychess.org', 'visuallychess.com', 'www.visuallychess.com']) {
  const ctx = await b.createBrowserContext(); const page = await newPage(ctx);
  seen.length = 0;
  await page.goto(`https://${host}/about?from=test`).catch(() => {});
  const u = await landed(page, HOME);
  await started(page);
  check(u.hostname === HOME && u.pathname === '/about' && u.search === '?from=test' && await page.evaluate(() => window.__bt?.tab) === 'about',
    `${host} goes to visuallychess.org (the page's link and query kept)`, u.href);
  check(await started(page), `${host}: the app starts on visuallychess.org`);
  await ctx.close();
}

// the old address with nothing stored: straight on, nothing shown
{
  const ctx = await b.createBrowserContext(); const page = await newPage(ctx);
  await page.goto('https://visuallychess.statichost.page/').catch(() => {});
  const u = await landed(page, HOME);
  check(u.hostname === HOME, 'old address, first visit: goes to visuallychess.org', u.href);
  check(await started(page) && !(await visible(page, '#moved')), 'no "moved" screen on visuallychess.org');
  await ctx.close();
}

// the old address with an empty progress record (e.g. after Reset): nothing to take, so on to the new one
{
  const ctx = await b.createBrowserContext(); const page = await newPage(ctx);
  await seed(page, 'visuallychess.statichost.page', { 'bt.v1.progress': { v: 2, attempts: [], clearedAt: Date.now() } });
  await page.goto('https://visuallychess.statichost.page/').catch(() => {});
  const u = await landed(page, HOME);
  check(u.hostname === HOME, 'old address with an empty record: goes to visuallychess.org', u.href);
  await ctx.close();
}

// the old address with results: stays, says it has moved; backup; stay for now; go
{
  const ctx = await b.createBrowserContext(); let page = await newPage(ctx);
  await seed(page, 'visuallychess.statichost.page', { 'bt.v1.progress': DRILL });
  await page.goto('https://visuallychess.statichost.page/', { waitUntil: 'networkidle0' });
  check(new URL(page.url()).hostname === 'visuallychess.statichost.page' && await started(page), 'old address with results: the app opens there');
  check(await visible(page, '#moved'), '"visuallychess has moved" is shown');
  check(await page.$eval('#moved-title', (e) => e.textContent) === 'visuallychess has moved', 'its title');
  check(await visible(page, '#moved-file') && !(await visible(page, '#moved-synced')), 'not logged in: how to take results along with a backup file');
  check(!(await visible(page, '#moved-app')), 'not an installed app: no reinstall note');
  check(await page.$eval('#moved-save', (e) => e.classList.contains('primary')), 'Save backup file is the main button');
  check(await page.evaluate(() => document.activeElement?.id) === 'moved-go', 'the Go button has the focus');
  check(await page.evaluate(() => window.__bt.progress.drills.length) === 1, 'the results are there underneath');
  await page.click('#moved-save'); await wait(400);
  check(/^Saved\./.test(await page.$eval('#moved-msg', (e) => e.textContent)), 'Save backup file: saved, with how to merge it', await page.$eval('#moved-msg', (e) => e.textContent));
  check(await page.$eval('#moved-go', (e) => e.classList.contains('primary')), 'after saving, Go is the main button');
  await page.click('#moved-later'); await wait(200);
  check(!(await visible(page, '#moved')), 'Stay here for now: the screen closes');
  await page.reload({ waitUntil: 'networkidle0' });
  check(await started(page) && !(await visible(page, '#moved')) && new URL(page.url()).hostname === 'visuallychess.statichost.page', 'reload in the same tab: stays closed, stays here');
  // a new tab asks again
  page = await newPage(ctx);
  await page.goto('https://visuallychess.statichost.page/', { waitUntil: 'networkidle0' });
  check(await visible(page, '#moved'), 'a new tab: shown again');
  await Promise.all([page.waitForNavigation({ timeout: 15000 }).catch(() => {}), page.click('#moved-go')]);
  const u = await landed(page, HOME);
  check(u.href === `https://${HOME}/`, 'Go to visuallychess.org opens its home page', u.href);
  check(await started(page) && !(await visible(page, '#moved')), 'visuallychess.org: no "moved" screen');
  check(await page.evaluate(() => window.__bt.progress.drills.length) === 0, 'the new address starts with its own (empty) progress');
  await ctx.close();
}

// saved opening lines alone are worth taking along too (redirect.js leaves them to main.js)
{
  const ctx = await b.createBrowserContext(); const page = await newPage(ctx);
  await seed(page, 'visuallychess.statichost.page', { 'bt.v1.settings': { savedLines: [{ name: 'Mine', moves: ['e4', 'e5'] }] } });
  await page.goto('https://visuallychess.statichost.page/', { waitUntil: 'networkidle0' });
  check(new URL(page.url()).hostname === 'visuallychess.statichost.page' && await visible(page, '#moved'), 'old address with only saved opening lines: "moved" is shown');
  await ctx.close();
}

// logged in with Lichess: results come back through sync; Go sends the newest first (here the sync
// server is unreachable, so it gives up after a few seconds and goes anyway)
{
  const ctx = await b.createBrowserContext(); const page = await newPage(ctx, { standalone: true });
  await seed(page, 'visuallychess.statichost.page', { 'bt.v1.progress': DRILL,
    'bt.v1.lichess': { token: 'lio_test', username: 'Tester', id: 'tester', at: Date.now() } });
  await page.goto('https://visuallychess.statichost.page/', { waitUntil: 'networkidle0' });
  check(await visible(page, '#moved') && await visible(page, '#moved-synced'), 'logged in: says so');
  // the app's first sync fails here (server unreachable): then the backup file is the way
  await page.waitForFunction(() => /didn't go through/.test(document.getElementById('moved-synced').textContent), { timeout: 15000 }).catch(() => {});
  const txt = await page.$eval('#moved-synced', (e) => e.textContent);
  check(/logged in with Lichess as Tester, but the last sync didn't go through/.test(txt), 'sync failed: says so and asks for a backup file', txt);
  check(await visible(page, '#moved-file') && await page.$eval('#moved-save', (e) => e.classList.contains('primary')), 'sync failed: file steps shown, Save is the main button');
  // a sync that went through (as the app records it): the login brings the results back
  await page.evaluate(() => { const k = 'bt.v1.sync', s = JSON.parse(localStorage.getItem(k) || '{}'); delete s.err; s.ok = Date.now(); s.user = 'tester'; s.epoch = 'e1'; localStorage.setItem(k, JSON.stringify(s)); });
  syncHangs = true;   // the sync on opening keeps running, so the stored state stays as it is
  await page.reload({ waitUntil: 'domcontentloaded' }); await started(page); await wait(300);
  const txt2 = await page.$eval('#moved-synced', (e) => e.textContent);
  check(/as Tester, and your results are synced \(last sync: today\)\. Log in with Lichess on visuallychess\.org/.test(txt2), 'synced: log in on visuallychess.org and they come back', txt2);
  check(!(await visible(page, '#moved-file')) && await page.$eval('#moved-go', (e) => e.classList.contains('primary')), 'synced: Go is the main button, no file steps');
  check(await visible(page, '#moved-app'), 'installed app: says to install it again from visuallychess.org');
  const t0 = Date.now();
  await Promise.all([page.waitForNavigation({ timeout: 20000 }).catch(() => {}), page.click('#moved-go')]);
  const u = await landed(page, HOME);
  check(u.hostname === HOME && Date.now() - t0 < 9000, 'Go: syncs first, but gives up after 5 s, then goes', `${Date.now() - t0} ms`);
  syncHangs = false;
  await ctx.close();
}

// visuallychess.org with results: nothing happens
{
  const ctx = await b.createBrowserContext(); const page = await newPage(ctx);
  await seed(page, HOME, { 'bt.v1.progress': DRILL });
  await page.goto(`https://${HOME}/`, { waitUntil: 'networkidle0' });
  check(new URL(page.url()).hostname === HOME && await started(page) && !(await visible(page, '#moved')), 'visuallychess.org with results: no redirect, no "moved" screen');
  await ctx.close();
}

// the login page is never sent elsewhere (a login finishes on the address it started on)
{
  const html = readFileSync('dist/lichess-login.html', 'utf8');
  check(!html.includes('redirect.js'), 'lichess-login.html has no redirect');
  const index = readFileSync('dist/index.html', 'utf8');
  check(index.indexOf('redirect.js') > 0 && index.indexOf('redirect.js') < index.indexOf('app.css'), 'index.html loads redirect.js first, in <head>');
  check(readFileSync('dist/sw.js', 'utf8').includes("'redirect.js'"), 'redirect.js is in the offline copy');
}

check(errors.length === 0, 'no page errors', errors.slice(0, 3).join(' | '));
await b.close();
console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
