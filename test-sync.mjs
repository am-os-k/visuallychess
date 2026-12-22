// Sync between two devices in the browser: the app (src/sync.js) talks to the real sync function
// (sync/handler.js, run here in Node against sync/fakes.mjs), and Lichess is faked as in
// test-login.mjs. Device A and B have different results; logging in syncs, Sync now brings the
// other device's results, a solved puzzle travels when the app goes to the background (only what is
// new), switching sync off, Delete my synced data, Log out.
// Needs dist/ built with a test address for the sync function and served on :8765:
//   VC_SYNC_URL=https://sync.test.invalid/ node build.mjs <puzzles-app.json>   (rebuild normally afterwards)
//   node test-sync.mjs
import puppeteer from 'puppeteer-core';
import { createHash } from 'node:crypto';
import { fakeS3, fakeLichess, useFakes } from './sync/fakes.mjs';
import { mergeProgress } from './src/progress-model.js';

const APP = 'http://localhost:8765/', SYNC = 'https://sync.test.invalid/';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };

// ---------------------------------------------------- server side (Node) ---
const tokens = new Map();   // login keys, shared by the browser-side Lichess and the function's
const s3 = await fakeS3(9320), li = await fakeLichess(9321, tokens);
useFakes({ s3, lichess: li });
process.env.COMPACT_PKGS = '2';   // ask for a combined copy early, to see it happen
const { handle } = await import('./sync/handler.js');
const sent = [];            // what the app sent to the sync function
// the server keeps sealed packages (protocol 2): merge them here to see what a fresh device would get
const stored = () => {
  const o = s3.objects.get('users/tester.json'); if (!o) return null;
  const s = JSON.parse(o);
  const parts = [s.base?.pkg, ...(s.pkgs || []).map((p) => p.pkg)].filter((p) => p?.data);
  return { ...s, data: parts.reduce((acc, p) => mergeProgress(acc, p.data), { v: 2, attempts: [] }) };
};

// ------------------------------------------------------------ fake Lichess ---
const codes = new Map(), revoked = [];
const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const cors = { 'access-control-allow-origin': '*' };
async function lichess(req) {
  const u = new URL(req.url());
  if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: { ...cors, 'access-control-allow-headers': 'Authorization, Content-Type', 'access-control-allow-methods': 'GET, POST, DELETE' } });
  if (u.pathname === '/oauth') {
    const back = new URL(u.searchParams.get('redirect_uri'));
    const code = `c${codes.size + 1}`;
    codes.set(code, u.searchParams.get('code_challenge'));
    back.searchParams.set('code', code); back.searchParams.set('state', u.searchParams.get('state'));
    return req.respond({ status: 302, headers: { location: back.href } });
  }
  if (u.pathname === '/api/token' && req.method() === 'POST') {
    const f = new URLSearchParams(req.postData() || '');
    if (b64url(createHash('sha256').update(f.get('code_verifier') || '').digest()) !== codes.get(f.get('code'))) return req.respond({ status: 400, headers: cors, body: '{}' });
    const token = `lio_t${tokens.size + 1}`;
    tokens.set(token, { id: 'tester', username: 'Tester' });
    return req.respond({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ access_token: token }) });
  }
  if (u.pathname === '/api/token' && req.method() === 'DELETE') { const t = (req.headers().authorization || '').slice(7); revoked.push(t); tokens.delete(t); return req.respond({ status: 204, headers: cors, body: '' }); }
  if (u.pathname === '/api/account') {
    const t = (req.headers().authorization || '').slice(7);
    if (!tokens.has(t)) return req.respond({ status: 401, headers: cors, body: '{}' });
    return req.respond({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(tokens.get(t)) });
  }
  return req.respond({ status: 404, headers: cors, body: '' });
}
// the sync function, answered from Node (its address is in the test build's CSP)
async function syncFn(req) {
  const body = req.postData() || '';
  try { const j = JSON.parse(body); sent.push({ full: j.full, n: j.pkg?.data?.attempts?.length, games: j.pkg?.data?.mygames?.length || 0, op: j.op, hasToken: !!j.token, ct: req.headers()['content-type'] }); } catch { /* */ }
  const r = await handle({ httpMethod: req.method(), headers: req.headers(), body });
  return req.respond({ status: r.statusCode, headers: r.headers, body: r.body });
}

// -------------------------------------------------------------- devices ---
let t0 = Date.now() - 86400e3;
const attempts = (ids) => ids.map((id) => ({ u: `u-${id}`, id, h: 6, ok: true, pr: 1500, prd: 80, t: t0 += 60e3 }));
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const errors = [];
async function device(ids) {
  const ctx = await b.createBrowserContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewport({ width: 1200, height: 900 });
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const h = new URL(req.url()).hostname;
    if (h === 'lichess.org') return lichess(req);
    if (h === 'sync.test.invalid') return syncFn(req);
    return req.continue();
  });
  await page.evaluateOnNewDocument((p) => {
    if (!localStorage.getItem('bt.v1.tab')) {
      localStorage.setItem('bt.v1.tab', 'settings'); localStorage.setItem('bt.v1.test', '1');
      localStorage.setItem('bt.v1.progress', JSON.stringify({ v: 2, attempts: p }));
    }
  }, attempts(ids));
  await page.goto(APP, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__bt);
  return page;
}
const vis = (page, sel) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).catch(() => false);
const text = (page, sel) => page.$eval(sel, (e) => e.textContent.trim()).catch(() => '');
const count = (page) => page.evaluate(() => window.__bt.progress.attempts.length);
async function login(page) {
  await page.click('#li-login');
  await page.waitForFunction(() => window.__bt && localStorage.getItem('bt.v1.lichess') && !document.getElementById('li-in').hidden, { timeout: 15000 });
}
const synced = (page) => page.waitForFunction(() => /Synced/.test(document.getElementById('li-sync-status').textContent), { timeout: 15000 }).then(() => true).catch(() => false);

// A: three puzzles, logs in: the first sync sends everything
const A = await device(['p1', 'p2', 'p3']);
check(await vis(A, '#li-login'), 'device A: logged out, Log in with Lichess');
await login(A);
check(await synced(A), 'device A: synced right after logging in', await text(A, '#li-sync-status'));
check(stored()?.data.attempts.length === 3, 'the server copy has A\'s 3 puzzles');
check(sent[0]?.full && sent[0].ct?.startsWith('text/plain'), 'the first sync sends everything, as a simple request (no preflight)', JSON.stringify(sent[0]));
check(await A.$eval('#li-sync-on', (e) => e.checked) && await vis(A, '#li-sync-now'), 'sync is on, with Sync now');
check((await text(A, '#bk-summary')).includes('synced with your Lichess account'), 'Backup says the progress is synced');
await A.screenshot({ path: '/home/claude/shots/sync-a.png', clip: await A.$eval('#lichess-box', (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y + scrollY, width: r.width, height: r.height }; }) }).catch(() => {});

// B: two other puzzles, logs in: gets A's three
const B = await device(['q1', 'q2']);
await login(B);
await synced(B);
await B.waitForFunction(() => window.__bt.progress.attempts.length === 5, { timeout: 10000 }).catch(() => {});
check(await count(B) === 5, 'device B: after logging in it has 5 puzzles (A\'s 3 added)', String(await count(B)));
check((await text(B, '#li-msg')).includes('3 puzzles'), 'and says what came from the other devices', await text(B, '#li-msg'));
check(stored()?.data.attempts.length === 5, 'the server copy has all 5');

// A: Sync now brings B's two
await A.click('#li-sync-now');
await A.waitForFunction(() => window.__bt.progress.attempts.length === 5, { timeout: 10000 }).catch(() => {});
check(await count(A) === 5, 'device A: Sync now brings B\'s 2 puzzles', String(await count(A)));
check(!sent[sent.length - 1].full, 'and sends only what is new', JSON.stringify(sent[sent.length - 1]));

// A: solves a puzzle, then goes to the background: the new result travels on its own
await A.evaluate(() => window.__bt.showTab('train'));
await A.waitForFunction(() => window.__bt.cur && !window.__bt.cur.busy, { timeout: 30000 });
const sol = await A.evaluate(() => window.__bt.cur.p.ss.split(' '));
for (let i = 0; i < sol.length; i += 2) {
  await A.$eval('#move-in', (e) => { e.value = ''; e.focus(); }); await A.type('#move-in', sol[i]); await A.keyboard.press('Enter'); await wait(450);
}
await A.waitForFunction(() => window.__bt.cur.done, { timeout: 5000 });
const before = sent.length;
await A.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });
await wait(1500);
check(stored()?.data.attempts.length === 6, 'a puzzle solved on A reaches the server when A goes to the background');
check(sent.length > before && sent[sent.length - 1].n <= 3, 'only the new result(s) were sent', JSON.stringify(sent[sent.length - 1]));
await A.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); });
await A.evaluate(() => window.__bt.showTab('settings'));

// B: Sync now brings it
await B.click('#li-sync-now');
await B.waitForFunction(() => window.__bt.progress.attempts.length === 6, { timeout: 10000 }).catch(() => {});
check(await count(B) === 6, 'device B: gets the puzzle A just solved');
check(await B.evaluate(() => Object.keys(window.__bt.progress.ratings).length > 0), 'ratings are recalculated from the merged results');

// more than 2 packages stored now: B is asked for a combined copy, and its next sync sends it
check(await B.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.sync') || '{}').compact === true), 'the server asks B for a combined copy');
const n1 = sent.length;
await B.click('#li-sync-now');
await B.waitForFunction(() => !JSON.parse(localStorage.getItem('bt.v1.sync') || '{}').compact, { timeout: 10000 }).catch(() => {});
const comb = stored();
check(sent.length > n1 && comb.base?.upTo >= 3 && comb.pkgs.length <= 1 && comb.data.attempts.length === 6,
  'B sends it: one combined copy replaces the packages before it, nothing lost', JSON.stringify({ upTo: comb.base?.upTo, pkgs: comb.pkgs.length, n: comb.data.attempts.length }));
await A.click('#li-sync-now');
await wait(800);
check(await count(A) === 6, 'A carries on as before');

// a folder of games on A goes out once (not again with the next syncs), reaches B, and when B deletes
// the folder its games go from A too
await A.evaluate(() => { const p = window.__bt.progress, t = Date.now();
  p.folders = [{ u: 'fo1', t, f: 'F', n: 'Study' }];
  p.mygames = Array.from({ length: 64 }, (_, i) => ({ u: `g${i}`, t, mv: 'e4 e5', w: `W${i}`, f: 'F' })).concat({ u: 'gx', t, mv: 'd4 d5' }); });
const press = async (page) => { const n = sent.length; await page.click('#li-sync-now'); for (let i = 0; i < 50 && sent.length === n; i++) await wait(100); await wait(500); return sent[sent.length - 1]; };
check((await press(A)).games === 65, 'A sends its new folder of games');
const again = [(await press(A)).games, (await press(A)).games];
check(again.join() === '0,0' && stored().data.mygames.length === 65, 'and does not send them again with the next syncs', again.join());
await press(B);
check(await B.evaluate(() => window.__bt.progress.mygames.length === 65 && window.__bt.progress.folders[0].n === 'Study'), 'B has the folder and its games');
check((await press(B)).games === 0, 'B does not send them back');
await B.evaluate(() => { window.__bt.showTab('memo'); }); await wait(500);
await B.click('#mm-folders [data-folder=F]'); await wait(300);
await B.click('#mm-delete'); await wait(100); await B.click('#mm-delete'); await wait(300);
await B.evaluate(() => { window.__bt.showTab('settings'); }); await wait(300);
await press(B); await press(A);
check(await A.evaluate(() => window.__bt.progress.mygames.length === 1 && !window.__bt.progress.folders), 'B deleted the folder: gone on A too, the other game stays');

// no login key outside its own entry
const stray = await B.evaluate(() => Object.keys(localStorage).filter((k) => k !== 'bt.v1.lichess' && /lio_/.test(localStorage.getItem(k))));
check(!stray.length, 'the login key is kept only in its own entry (not in the sync state)', stray.join(','));

// B: switch sync off
await B.click('#li-sync-on');
check(!(await vis(B, '#li-sync-now')) && (await text(B, '#li-sync-status')).includes('off'), 'switching sync off on B: no Sync now, "Sync is off on this device."');
const n0 = sent.length;
await B.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
await wait(500);
check(sent.length === n0, 'with sync off, nothing is sent');

// A: Delete my synced data
await A.$eval('#li-more', (d) => { d.open = true; });
await A.click('#li-delete');
check(await vis(A, '#li-delete-ask'), 'Delete asks first');
await A.click('#li-delete-ok');
await A.waitForFunction(() => /deleted/.test(document.getElementById('li-msg').textContent), { timeout: 5000 }).catch(() => {});
check(!stored(), 'Delete removes the server copy');
check(!(await A.$eval('#li-sync-on', (e) => e.checked)) && await count(A) === 6, 'sync is off on A, its own progress stays', await text(A, '#li-msg'));
await A.$eval('#li-more', (d) => { d.open = true; });
await A.screenshot({ path: '/home/claude/shots/sync-a-deleted.png', fullPage: true });

// B: switch on again: the server copy is new, so B sends everything
await B.click('#li-sync-on');
await B.waitForFunction(() => /Synced/.test(document.getElementById('li-sync-status').textContent), { timeout: 10000 }).catch(() => {});
check(stored()?.data.attempts.length === 6 && sent[sent.length - 1].full, 'B switched on again: it sends everything to the new copy');

// B: log out
await B.click('#li-logout');
await B.waitForFunction(() => !document.getElementById('li-out').hidden);
const st = await B.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.sync') || '{}'));
check(!st.epoch && !st.have && revoked.length === 1, 'log out: sync state forgotten, login cancelled at Lichess', JSON.stringify(st));
check(await count(B) === 6, 'and B keeps its progress');

check(s3.log.every((x) => x.ok), 'every storage request was signed correctly', `${s3.log.length} requests`);
check(!errors.length, 'no page errors', errors.join(' | '));
await b.close(); s3.server.close(); li.server.close();
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
