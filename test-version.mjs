// Settings → Version and Advanced (src/release.js, CHANGELOG.md, tools/changelog.mjs): the version number
// and "What's new" from CHANGELOG.md; Advanced closed until tapped; "Try the beta version" shows the
// warning first (Cancel, ×, Escape, a tap outside close it; "Save backup file" only without sync) and
// then opens the beta's address; at the beta's address (served here from dist/ by intercepting the
// requests) the page has the beta mark, the "In the beta" changes and "Back to the normal version".
// Phone size: the warning fits the screen. Plus the changelog tool itself (format check, release).
// Needs dist/ served on :8765.   node test-version.mjs
import puppeteer from 'puppeteer-core';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
import { readChangelog, parseChangelog, release, compareVersions } from './tools/changelog.mjs';

const URL = 'http://localhost:8765/';
const BETA = 'https://am-os-k.github.io/visuallychess/', LIVE = 'https://visuallychess.org/';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };

// --- the changelog tool -------------------------------------------------------------------------
const log = readChangelog();
check(/^\d{4}\.\d{2}\.\d{2}(\.\d+)?$/.test(log.version), `CHANGELOG.md has a version (${log.version})`);
check(parseChangelog(readFileSync('CHANGELOG.md', 'utf8')).problems.length === 0, 'CHANGELOG.md format is fine');
check(compareVersions('2026.12.17', '2026.12.17.2') < 0 && compareVersions('2026.12.18', '2026.12.17.3') > 0, 'versions sort by date, then .2, .3');
const sample = '# x\n\n## Next\n- new thing\n\n## 2026.12.17\n- old thing\n';
const r1 = release(sample, new Date('2026-12-18T10:00:00Z'));
check(r1.version === '2026.12.18' && /## 2026\.12\.18\n- new thing/.test(r1.text), 'release turns Next into today\'s version');
const r2 = release(sample, new Date('2026-12-17T22:00:00Z'));
check(r2.version === '2026.12.17.2', 'a second release on the same day gets .2', r2.version);
check(parseChangelog('## 2026.12.17\n- a\n## 2026.12.18\n- b\n').problems.length === 1, 'check: a newer version below an older one is a mistake');
check(parseChangelog('## 2026.12.17\n- a\n## Next\n- b\n').problems.length === 1, 'check: Next below a version is a mistake');
check(parseChangelog('## 17 Dec\n- a\n').problems.length >= 1, 'check: a heading that is not a version is a mistake');

// --- names that ad blockers hide ----------------------------------------------------------------
// uBlock Origin, AdBlock and Brave use EasyList, which hides any element with id or class "adv-box",
// "ad-banner", "sponsor-box" and thousands like them on every site: Settings → Advanced was invisible
// in Firefox with uBlock Origin while it was called adv-box (December 2026). So no id or class in the
// page or the stylesheet may start with these words.
const AD_WORDS = /^(ad|ads|adv|advert|advertisement|sponsor|sponsored|banner|promo|promoted)([-_]|$)/i;
const names = new Set();
const page0 = readFileSync('index.html', 'utf8'), css0 = readFileSync('src/app.css', 'utf8');
for (const m of page0.matchAll(/\bid="([^"]+)"/g)) names.add(m[1]);
for (const m of page0.matchAll(/\bclass="([^"]+)"/g)) m[1].split(/\s+/).forEach((c) => names.add(c));
for (const m of css0.replace(/url\([^)]*\)|"[^"]*"/g, '').matchAll(/(?<![\w-])[.#]([A-Za-z_][\w-]*)/g)) names.add(m[1]);
const adLike = [...names].filter((n) => AD_WORDS.test(n));
check(adLike.length === 0, 'no id or class that ad blockers hide (adv-…, ad-…, banner…)', adLike.join(', '));

// --- the app ----------------------------------------------------------------------------------
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.onnx': 'application/octet-stream' };
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const errors = [];
const ctx = await b.createBrowserContext();
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error' && !/favicon|ERR_FAILED|status of 404|net::/.test(m.text())) errors.push(m.text()); });
await page.setBypassServiceWorker(true);
// no offline copy at the made-up addresses (its script would come from the real host)
await page.evaluateOnNewDocument(() => { if (location.hostname !== 'localhost' && navigator.serviceWorker) navigator.serviceWorker.register = () => new Promise(() => {}); });
// the beta's and the live site's addresses answer from dist/ here
await page.setRequestInterception(true);
const asked = [];
page.on('request', (req) => {
  const u = new globalThis.URL(req.url());
  const base = req.url().startsWith(BETA) ? BETA : req.url().startsWith(LIVE) ? LIVE : null;
  if (!base) return req.continue();
  if (req.isNavigationRequest()) asked.push(u.origin + u.pathname);
  let path = decodeURIComponent(u.pathname.slice(new globalThis.URL(base).pathname.length)) || 'index.html';
  const file = join('dist', path);
  if (!existsSync(file) || path.includes('..')) return req.respond({ status: 404, body: 'not found' });
  return req.respond({ status: 200, body: readFileSync(file), headers: { 'content-type': TYPES[extname(file)] || 'application/octet-stream' } });
});
await page.setViewport({ width: 1280, height: 900 });
await page.goto(URL, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt);

const openSettings = async () => { if (await page.evaluate(() => window.__bt.tab) !== 'settings') { await page.click('.tabs [data-tab="settings"]'); await wait(300); } };
const visible = (sel) => page.$eval(sel, (e) => (e.checkVisibility ? e.checkVisibility() : !!(e.offsetWidth || e.offsetHeight))).catch(() => false);
const text = (sel) => page.$eval(sel, (e) => e.textContent.replace(/\s+/g, ' ').trim());

await openSettings();
check((await text('#ver-line')).includes(`Version ${log.version}`), 'Settings shows the version number', await text('#ver-line'));
check(!(await page.$eval('#ver-news', (e) => e.open)), "What's new starts closed");
await page.click('#ver-news summary'); await wait(150);
const items = await page.$$eval('#ver-list .ver-item', (els) => els.map((e) => e.querySelector('h3').textContent));
check(items.length === log.versions.length && items[0].startsWith(log.version), "What's new lists the latest versions, newest first", items.slice(0, 3).join(' | '));
check(await page.$$eval('#ver-list .ver-next', (e) => e.length) === 0, 'the normal version never shows the "Next" changes');
check(!(await visible('#beta-tag')) && !(await page.evaluate(() => document.documentElement.classList.contains('is-beta'))), 'no beta mark on the normal version');
check(!(await page.$eval('#advanced-box', (e) => e.open)) && !(await visible('#beta-try')), 'Advanced is closed: its button is hidden');
await page.click('#advanced-box > summary'); await wait(150);
check(await visible('#beta-try') && !(await visible('#beta-leave')), 'a tap opens Advanced: "Try the beta version"');

// the warning
await page.click('#beta-try'); await wait(150);
check(await visible('#beta-pop'), 'the warning pops up');
const warn = await text('#beta-pop-text');
check(/Not recommended/.test(warn) && /break or change back/.test(warn) && /updates more often/.test(warn), 'it says not recommended, more updates, may break or change back');
check(warn.includes('am-os-k.github.io/visuallychess') && /backup file/.test(warn), 'it names the beta\'s address and how progress comes along');
check(await visible('#beta-pop-save'), 'without sync it offers "Save backup file"');
await page.click('#beta-pop-cancel'); await wait(100);
check(!(await visible('#beta-pop')), 'Cancel closes it');
await page.click('#beta-try'); await wait(100); await page.keyboard.press('Escape'); await wait(100);
check(!(await visible('#beta-pop')), 'Escape closes it');
await page.click('#beta-try'); await wait(100); await page.click('#beta-pop-x'); await wait(100);
check(!(await visible('#beta-pop')), '× closes it');
await page.click('#beta-try'); await wait(100); await page.mouse.click(5, 5); await wait(100);
check(!(await visible('#beta-pop')), 'a tap outside closes it');
check(asked.length === 0, 'nothing has left for the beta yet');

// on a phone: the warning fits the screen (a new viewport with touch reloads the page)
await page.setViewport({ width: 390, height: 740, isMobile: true, hasTouch: true });
await page.waitForFunction(() => window.__bt); await wait(300);
await openSettings();
if (!(await page.$eval('#advanced-box', (e) => e.open))) { await page.tap('#advanced-box > summary'); await wait(150); }
await page.$eval('#beta-try', (e) => e.scrollIntoView({ block: 'center' })); await wait(150);
await page.tap('#beta-try'); await wait(150);
const fit = await page.$eval('#beta-pop .pop-card', (e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; });
check(fit, 'phone: the warning fits the screen');
const goBox = await page.$eval('#beta-pop-go', (e) => { const r = e.getBoundingClientRect(); return r.bottom <= innerHeight && r.width > 100; });
check(goBox, 'phone: "Open the beta" is on screen');
await page.click('#beta-pop-go');
await page.waitForFunction((u) => location.href.startsWith(u), { timeout: 10000 }, BETA).catch(() => {});
check(page.url().startsWith(BETA), '"Open the beta" goes to the beta\'s address', page.url());
await page.waitForFunction(() => window.__bt, { timeout: 15000 }).catch(() => {});

// the beta
await page.setViewport({ width: 1280, height: 900 });
await wait(200);
check(await page.evaluate(() => document.documentElement.classList.contains('is-beta')), 'the beta marks itself (is-beta)');
check(await visible('#beta-tag'), 'the beta shows "beta" next to the name');
await openSettings();
check(/Beta version/.test(await text('#ver-line')), 'Settings says "Beta version"', await text('#ver-line'));
await page.click('#ver-news summary'); await wait(150);
const next = await page.$$eval('#ver-list .ver-next li', (els) => els.map((e) => e.textContent));
check(next.length === log.next.length && (log.next.length === 0 || next[0] === log.next[0]), 'the beta lists the "Next" changes first', next.join(' | '));
await page.click('#advanced-box > summary'); await wait(150);
check(await visible('#beta-leave') && !(await visible('#beta-try')), 'the beta\'s Advanced: "Back to the normal version"');
await page.click('#beta-leave'); await wait(150);
check(/normal version/.test(await text('#beta-pop-title')) && /visuallychess\.org/.test(await text('#beta-pop-text')), 'going back asks first and names the normal address');
await page.click('#beta-pop-go');
await page.waitForFunction((u) => location.href.startsWith(u), { timeout: 10000 }, LIVE).catch(() => {});
check(page.url().startsWith(LIVE), '"Go to the normal version" goes to the normal address', page.url());

check(errors.length === 0, 'no page errors', errors.join(' | '));
await b.close();
console.log(failures ? `${failures} failure(s)` : 'all version / beta tests passed');
process.exit(failures ? 1 : 0);
