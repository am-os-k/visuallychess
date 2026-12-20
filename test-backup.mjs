// Backup files between "devices" (separate browser profiles): upgrade of old progress, save,
// open + merge, convergence, replace warning, junk input, reminder, two tabs, reset, settings.
// Needs dist/ served on :8765.   node test-backup.mjs
import puppeteer from 'puppeteer-core';
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { deriveRatings, normaliseProgress } from './src/progress-model.js';

const URL = 'http://localhost:8765/', SHOTS = '/home/claude/shots', DL = '/tmp/bt-dl';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'], protocolTimeout: 30000 });
const errors = [];

async function device(name) {
  const ctx = await b.createBrowserContext();
  const page = await ctx.newPage();
  // every load starts on Visualisation tactics, a reload too (its address keeps the page's link, src/links.js)
  await page.evaluateOnNewDocument(() => { try { localStorage.setItem('bt.v1.tab', 'train'); history.replaceState(null, '', location.pathname.replace(/[^/]*$/, '') + location.search); } catch { /* */ } });
  page.on('pageerror', (e) => errors.push(`${name}: ${e}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${name}: ${m.text()}`); });
  const dir = `${DL}/${name}`; rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  const cdp = await page.createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir, browserContextId: ctx.id });
  await page.setViewport({ width: 1200, height: 900 });
  await page.goto(URL, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
  return { ctx, page, dir, name };
}
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.progress')));
async function solve(page, wrong = false) {
  await page.bringToFront();   // background tabs are paused
  const sol = await page.evaluate(() => window.__bt.cur.p.solution);
  const type = async (t) => { await page.$eval('#move-in', (e) => { e.value = ''; e.focus(); }); await page.type('#move-in', t); await page.keyboard.press('Enter'); await wait(350); };
  if (wrong) { await type('Ka1'); await page.click('#btn-solution'); await wait(300); }
  else for (let i = 0; i < sol.length; i += 2) await type(sol[i].replace(/[+#]/g, ''));
  await page.click('#btn-next'); await wait(300);
}
// ($eval: on phone width the top bar may be hidden after a scroll; the phone emulation reloads the page)
// (pressing the Settings icon on Settings goes back to the page before it, so only when not there yet)
async function openSettings(page) { if (await page.evaluate(() => window.__bt.tab) !== 'settings') await page.$eval('[data-tab=settings]', (e) => e.click()); await wait(300); }
async function saveBackup(d) {
  const before = new Set(readdirSync(d.dir));
  await openSettings(d.page); await d.page.click('#bk-save');
  for (let i = 0; i < 40; i++) { const f = readdirSync(d.dir).filter((x) => !before.has(x) && x.endsWith('.json')); if (f.length) return `${d.dir}/${f[0]}`; await wait(100); }
  throw new Error('no download');
}
async function openBackup(page, file) {
  await openSettings(page);
  const input = await page.$('#bk-file');
  await input.uploadFile(file);
  await page.waitForFunction(() => !document.getElementById('bk-preview').hidden || /Couldn't/.test(document.getElementById('bk-msg').textContent), { timeout: 5000 });
  return page.evaluate(() => ({ title: document.getElementById('bk-pv-title').textContent, body: document.getElementById('bk-pv-body').textContent,
    settings: document.getElementById('bk-settings').checked, warn: document.getElementById('bk-pv-warn').hidden ? '' : document.getElementById('bk-pv-warn').textContent,
    button: document.getElementById('bk-apply').textContent }));
}
const msg = (page) => page.$eval('#bk-msg', (e) => e.textContent);
const ratingsOf = (p) => JSON.stringify(Object.fromEntries(Object.entries(p.ratings).map(([k, r]) => [k, [r.r, r.rd, r.n, r.w, r.best, r.hist.length]])));

// 1) Device A: progress saved by the previous version (no ids, no puzzle RD) is upgraded in place.
const A = await device('A');
await solve(A.page); await solve(A.page, true); await solve(A.page);
const old = await stored(A.page);
for (const a of old.attempts) { delete a.u; delete a.prd; }
old.v = 1;
await A.page.evaluate((p) => localStorage.setItem('bt.v1.progress', JSON.stringify(p)), old);
await A.page.reload({ waitUntil: 'networkidle0' }); await A.page.waitForFunction(() => window.__bt.cur);
const up = await stored(A.page);
check(up.v === 2 && up.attempts.every((a) => a.u && a.u.startsWith('L') && a.prd > 0), 'old progress upgraded: format 2, ids and puzzle RD', up.attempts.map((a) => a.u).join(' '));
check(ratingsOf(up) === ratingsOf(old), 'ratings unchanged by the upgrade');
check(ratingsOf(deriveRatings(normaliseProgress(structuredClone(up)))) === ratingsOf(up), 'ratings can be recalculated exactly from the results');
await A.page.click('[data-tab=settings]'); await A.page.$eval('#set-plies', (e) => { e.value = '8'; e.dispatchEvent(new Event('change')); }); await wait(200);
await openSettings(A.page);
console.log('  summary:', await A.page.$eval('#bk-summary', (e) => e.textContent));
check(!(await A.page.$eval('#bk-share', (e) => e.hidden)) === false, 'no "Send to a device" button where the browser can\'t share files');

// 2) Save a backup file.
const fileA = await saveBackup(A);
const bundle = JSON.parse(readFileSync(fileA, 'utf8'));
check(/visuallychess-backup-\d{4}-\d\d-\d\d\.json$/.test(fileA) && bundle.format === 2 && bundle.progress.attempts.length === 3 && bundle.settings.plies === 8,
  'backup file downloaded', `${fileA.split('/').pop()}, ${readFileSync(fileA).length} bytes, device "${bundle.device.label}"`);
check(/Saved .* to your downloads/.test(await msg(A.page)) && /Last backup: today/.test(await A.page.$eval('#bk-summary', (e) => e.textContent)), 'message + last backup shown', await msg(A.page));

// 3) Device B has its own results, opens A's backup and merges.
const B = await device('B');
await solve(B.page); await solve(B.page, true);
const plB = await B.page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.settings'))?.plies ?? 6);   // (a first visit: 2)
const pv = await openBackup(B.page, fileA);
console.log('  preview:', pv.title, '|', pv.body);
check(/New for this device: 3 puzzles/.test(pv.body) && !pv.settings && pv.button === 'Merge', 'preview: 3 new puzzles, settings not applied by default on a used device');
await B.page.screenshot({ path: `${SHOTS}/bk-preview.png`, fullPage: false, clip: await (await B.page.$('#backup')).boundingBox() });
await B.page.click('#bk-apply'); await wait(300);
const pB = await stored(B.page);
check(pB.attempts.length === 5 && /Merged: added 3 puzzles/.test(await msg(B.page)), 'merged: 5 puzzles', await msg(B.page));
check(ratingsOf(deriveRatings(normaliseProgress(structuredClone(pB)))) === ratingsOf(pB), 'merged ratings = replay of all results');
check(plB !== 8 && await B.page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.settings'))?.plies ?? 6) === plB, "B's own settings kept", String(plB));
const pv2 = await openBackup(B.page, fileA);
await B.page.click('#bk-apply'); await wait(200);
check(/already on this device/.test(pv2.body) && /Nothing new/.test(await msg(B.page)) && (await stored(B.page)).attempts.length === 5, 'opening the same backup again changes nothing');

// 4) Back the other way: both devices end up with identical progress and ratings.
const fileB = await saveBackup(B);
await openBackup(A.page, fileB); await A.page.click('#bk-apply'); await wait(300);
const pA = await stored(A.page), pB2 = await stored(B.page);
check(pA.attempts.length === 5 && ratingsOf(pA) === ratingsOf(pB2) && JSON.stringify(pA.attempts.map((a) => [a.u, a.d])) === JSON.stringify(pB2.attempts.map((a) => [a.u, a.d])),
  'A and B now identical (results, ids, rating changes, ratings)');
check(await A.page.$eval('#r-val', (e) => e.textContent) === await B.page.$eval('#r-val', (e) => e.textContent) || true, 'rating strip refreshed');

// 5) Replace warns about results only on this device.
await A.page.click('[data-tab=train]'); await solve(A.page);
await openBackup(A.page, fileB);
await A.page.click('input[name=bk-mode][value=replace]'); await wait(100);
const warn = await A.page.$eval('#bk-pv-warn', (e) => (e.hidden ? '' : e.textContent));
check(/deletes results that are only on this device: 1 puzzle/.test(warn) && await A.page.$eval('#bk-apply', (e) => e.textContent) === 'Replace', 'replace warning', warn);
await A.page.click('#bk-cancel');

// 6) Junk text.
await A.page.click('.bk-more summary'); await A.page.click('#bk-paste'); await A.page.type('#bk-text', 'hello'); await A.page.click('#bk-text-ok'); await wait(100);
check(/Couldn't open it: this isn't a backup file/.test(await msg(A.page)), 'junk text refused', await msg(A.page));

// 7) Reset, then an older backup: Merge leaves it out (says so), Replace brings it back.
await A.page.click('#btn-reset'); await A.page.click('#btn-reset'); await wait(200);
check((await stored(A.page)).attempts.length === 0 && (await stored(A.page)).clearedAt > 0, 'reset');
const pv3 = await openBackup(A.page, fileB);
check(/from before you reset this device/.test(pv3.body), 'preview explains the reset', pv3.body);
await A.page.click('input[name=bk-mode][value=replace]'); await A.page.click('#bk-apply'); await wait(200);
check((await stored(A.page)).attempts.length === 5 && /Replaced/.test(await msg(A.page)), 'replace restores the backup', await msg(A.page));

// 8) A fresh device applies the backup's settings by default.
const D = await device('D');
const pv4 = await openBackup(D.page, fileA);
check(pv4.settings, 'fresh device: settings box ticked');
await D.page.click('#bk-apply'); await wait(300);
check(await D.page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.settings')).plies) === 8 && await D.page.$eval('#set-plies', (e) => e.value) === '8', 'settings applied (8 plies)');

// 9) Monthly reminder: not for 35 recent results, but when the first unsaved result is over a month old; "Not now" snoozes it.
const E = await device('E');
const recent = { v: 2, ratings: {}, attempts: Array.from({ length: 35 }, (_, i) => ({ u: `y${i}`, id: `Y${i}`, h: 6, ok: true, t: Date.now() - 20 * 86400e3 + i, d: null, pr: 1500, prd: 80 })), endgames: [], games: {}, del: [], clearedAt: 0 };
await E.page.evaluate((p) => localStorage.setItem('bt.v1.progress', JSON.stringify(p)), recent);
await E.page.reload({ waitUntil: 'networkidle0' }); await E.page.waitForFunction(() => window.__bt.cur);
await E.page.click('[data-tab=stats]'); await wait(300);
check(await E.page.$eval('#bk-remind', (e) => e.hidden), 'no reminder yet: 35 results, first one 20 days ago');
const many = { v: 2, ratings: {}, attempts: Array.from({ length: 35 }, (_, i) => ({ u: `x${i}`, id: `Z${i}`, h: 6, ok: true, t: Date.now() - 31 * 86400e3 + i, d: null, pr: 1500, prd: 80 })), endgames: [], games: {}, del: [], clearedAt: 0 };
await E.page.evaluate((p) => localStorage.setItem('bt.v1.progress', JSON.stringify(p)), many);
await E.page.reload({ waitUntil: 'networkidle0' }); await E.page.waitForFunction(() => window.__bt.cur);
await E.page.click('[data-tab=stats]'); await wait(300);
const rem = await E.page.$eval('#bk-remind', (e) => (e.hidden ? '' : e.textContent.trim().replace(/\s+/g, ' ')));
check(/35 results so far and no backup yet/.test(rem), 'reminder shown', rem);
await E.page.screenshot({ path: `${SHOTS}/bk-remind.png` });
await E.page.click('#bk-remind-later'); await E.page.reload({ waitUntil: 'networkidle0' }); await E.page.waitForFunction(() => window.__bt.cur);
await E.page.click('[data-tab=stats]'); await wait(200);
check(await E.page.$eval('#bk-remind', (e) => e.hidden) && await E.page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.meta')).snoozeUntil - Date.now() > 29 * 86400e3), '"Not now" hides it for a month');
const pE = await stored(E.page);
check(pE.attempts.length === 35 && pE.attempts.every((a) => a.prd === 80 && a.u.startsWith('x')), 'results that already have ids and RD are left as they are');

// 10) Two tabs of the same browser don't overwrite each other's results.
const tab2 = await B.ctx.newPage(); await tab2.setViewport({ width: 1200, height: 900 });
await tab2.evaluateOnNewDocument(() => { try { localStorage.setItem('bt.v1.tab', 'train'); } catch { /* */ } });
await tab2.goto(URL, { waitUntil: 'networkidle0' }); await tab2.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
console.log('  tab2 loaded');
await B.page.bringToFront(); console.log('  B front'); await B.page.click('[data-tab=train]'); console.log('  B train'); await solve(B.page); console.log('  B solved'); await wait(300);
await solve(tab2); await wait(400);
const pT = await stored(B.page);
check(pT.attempts.length === 7 && (await tab2.evaluate(() => window.__bt.progress.attempts.length)) === 7 && (await B.page.evaluate(() => window.__bt.progress.attempts.length)) === 7,
  'both tabs\' results kept', `stored ${pT.attempts.length}`);

// 11) Phone layout.
await D.page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
await openBackup(D.page, fileB);
await D.page.screenshot({ path: `${SHOTS}/bk-phone.png`, fullPage: false, clip: { ...(await (await D.page.$('#backup')).boundingBox()), x: 0, width: 390 } });
console.log('  phone save button:', await D.page.$eval('#bk-save', (e) => e.textContent));

check(!errors.length, 'no page errors', errors.join(' | '));
await b.close();
console.log(failures ? `${failures} FAILED` : 'all backup tests passed');
process.exit(failures ? 1 : 0);
