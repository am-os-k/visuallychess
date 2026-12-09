// Moving to sync protocol 2 while people use the app: the new app first talks to the sync function
// as it ran before (sync/handler-v1.mjs) and falls back to the old protocol without an error; once
// the new function (sync/handler.js) is uploaded, the devices switch by themselves (within 15
// minutes), keep the same copy, and each sends everything once so drill scores reach the others.
// Needs dist/ built with a test address for the sync function and served on :8765:
//   VC_SYNC_URL=https://sync.test.invalid/ node build.mjs <puzzles-app.json>   (rebuild normally afterwards)
//   node test-sync-upgrade.mjs
import puppeteer from 'puppeteer-core';
import { createHash } from 'node:crypto';
import { fakeS3, fakeLichess, useFakes } from './sync/fakes.mjs';

const APP = 'http://localhost:8765/';
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };

const tokens = new Map();
const s3 = await fakeS3(9330), li = await fakeLichess(9331, tokens);
useFakes({ s3, lichess: li });
const oldFn = (await import('./sync/handler-v1.mjs')).handle, newFn = (await import('./sync/handler.js')).handle;
let handle = oldFn;                     // the function that runs on Scaleway now
const sent = [];
const stored = () => { const o = s3.objects.get('users/tester.json'); return o ? JSON.parse(o) : null; };

// ------------------------------------------------------------ fake Lichess ---
const codes = new Map();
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
  if (u.pathname === '/api/account') {
    const t = (req.headers().authorization || '').slice(7);
    if (!tokens.has(t)) return req.respond({ status: 401, headers: cors, body: '{}' });
    return req.respond({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(tokens.get(t)) });
  }
  return req.respond({ status: 404, headers: cors, body: '' });
}
async function syncFn(req, who) {
  const body = req.postData() || '';
  try { const j = JSON.parse(body); sent.push({ who, op: j.op, full: j.full, n: (j.pkg?.data || j.data)?.attempts?.length ?? 0, drills: (j.pkg?.data || j.data)?.drills?.length ?? 0, base: !!j.base }); } catch { /* */ }
  let b = body;
  // the live old function bundles the progress model from before the drills: it drops drill scores
  if (handle === oldFn) { try { const j = JSON.parse(body); if (j.data) delete j.data.drills; b = JSON.stringify(j); } catch { /* */ } }
  const r = await handle({ httpMethod: req.method(), headers: req.headers(), body: b });
  return req.respond({ status: r.statusCode, headers: r.headers, body: r.body });
}

// -------------------------------------------------------------- devices ---
let t0 = Date.now() - 86400e3;
const attempts = (ids) => ids.map((id) => ({ u: `u-${id}`, id, h: 6, ok: true, pr: 1500, prd: 80, t: t0 += 60e3 }));
const drill = (u, s) => ({ u, t: t0 += 60e3, d: 'colour', s, m: 0 });
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const errors = [];
async function device(who, progress) {
  const ctx = await b.createBrowserContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewport({ width: 1200, height: 900 });
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const h = new URL(req.url()).hostname;
    if (h === 'lichess.org') return lichess(req);
    if (h === 'sync.test.invalid') return syncFn(req, who);
    return req.continue();
  });
  await page.evaluateOnNewDocument((p) => {
    if (!localStorage.getItem('bt.v1.tab')) {
      localStorage.setItem('bt.v1.tab', 'settings'); localStorage.setItem('bt.v1.test', '1');
      localStorage.setItem('bt.v1.progress', JSON.stringify(p));
    }
  }, progress);
  await page.goto(APP, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__bt);
  return page;
}
const status = (page) => page.$eval('#li-sync-status', (e) => e.textContent.trim()).catch(() => '');
const n = (page) => page.evaluate(() => ({ attempts: window.__bt.progress.attempts.length, drills: (window.__bt.progress.drills || []).length }));
const state = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.sync') || '{}'));
async function login(page) {
  await page.click('#li-login');
  await page.waitForFunction(() => window.__bt && localStorage.getItem('bt.v1.lichess') && !document.getElementById('li-in').hidden, { timeout: 15000 });
}
const synced = (page) => page.waitForFunction(() => /Synced/.test(document.getElementById('li-sync-status').textContent), { timeout: 15000 }).then(() => true).catch(() => false);
async function syncNow(page) {
  const k = sent.length, ok0 = (await state(page)).ok || 0;
  await page.click('#li-sync-now');
  await page.waitForFunction((ok0) => { const s = JSON.parse(localStorage.getItem('bt.v1.sync') || '{}'); return (s.ok || 0) !== ok0 || s.err; }, { timeout: 10000 }, ok0).catch(() => {});
  await new Promise((r) => setTimeout(r, 300));
  return sent.slice(k);
}

// ------------------------------------------- the function from before ---
const A = await device('A', { v: 2, attempts: attempts(['p1', 'p2', 'p3']), drills: [drill('dA', 21)] });
await login(A);
check(await synced(A), 'old function: A syncs without an error', await status(A));
const aOps = sent.filter((x) => x.who === 'A').map((x) => x.op);
check(aOps.join() === 'sync2,sync', 'it tried the new protocol, then used the old one', aOps.join());
check(stored()?.rev && !stored().pkgs, 'the old function keeps its own one merged copy', JSON.stringify({ epoch: stored()?.epoch, rev: stored()?.rev }));
const epoch = stored().epoch;

const B = await device('B', { v: 2, attempts: attempts(['p4', 'p5']), drills: [drill('dB', 25)] });
await login(B);
check(await synced(B) && (await n(B)).attempts === 5 && (await n(B)).drills === 1, 'B logs in: it gets A\'s puzzles through the old function (not its drill score)', JSON.stringify(await n(B)));
let ops = await syncNow(A);
check(ops.length === 1 && ops[0].op === 'sync' && (await n(A)).attempts === 5, 'A: Sync now uses the old protocol straight away (no new try within 15 minutes)', JSON.stringify(ops));
check((await state(A)).have === undefined, 'nothing counted as synced with the new protocol yet');

// -------------------------------------------- the new function is uploaded ---
handle = newFn;
for (const p of [A, B]) await p.evaluate(() => { const real = Date.now.bind(Date); Date.now = () => real() + 16 * 60e3; });
ops = await syncNow(A);
check(ops.length === 1 && ops[0].op === 'sync2' && !ops[0].full && ops[0].n === 5 && ops[0].drills >= 1,
  'after 15 minutes A tries again: new protocol, sends everything once (drill scores too)', JSON.stringify(ops));
check(stored()?.v === 2 && stored().epoch === epoch, 'the old copy became the base of the new one: same copy, nobody starts over', JSON.stringify({ v: stored()?.v, epoch: stored()?.epoch === epoch }));
check(await synced(A), 'A: no error', await status(A));
ops = await syncNow(B);
check(ops[0]?.op === 'sync2' && ops[0].n === 5 && (await n(B)).drills === 2, 'B switches too, sends everything once and gets A\'s drill score', JSON.stringify({ ops, n: await n(B) }));
ops = await syncNow(A);
check((await n(A)).drills === 2 && (await n(A)).attempts === 5, 'A gets B\'s drill score', JSON.stringify(await n(A)));
check(ops[0]?.op === 'sync2' && !ops[0].n, 'and from now on sends only what is new', JSON.stringify(ops));
const st = await state(A);
check(st.model === 1 && st.have > 0 && !st.rev && !st.old, 'A\'s sync state is the new one', JSON.stringify({ model: st.model, have: st.have, rev: st.rev, old: st.old }));

check(!errors.length, 'no page errors', errors.join(' | '));
await b.close(); s3.close?.(); li.close?.();
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
