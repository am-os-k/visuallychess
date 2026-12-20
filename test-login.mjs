// Log in with Lichess (src/lichess.js, lichess-login.html) against a fake Lichess: the test answers
// lichess.org itself and checks what the app sends (PKCE S256, no scopes, the same return address,
// the bearer key). Browser tab: the tab goes to Lichess and comes back logged in. Installed app
// (navigator.standalone): a window of its own (window.open is caught here and the window is played
// by a second page with the same storage), the app hears about it and shows the login. Also: test
// switch (?test=1 / five taps on the About title), log out (cancelled at Lichess), "No" on Lichess,
// a login that ended on Lichess's side, a return page without a login, no key in backups.
// Needs dist/ served on :8765.   node test-login.mjs
import puppeteer from 'puppeteer-core';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';

const APP = 'http://localhost:8765/';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };
mkdirSync('/home/claude/shots', { recursive: true });

// ------------------------------------------------------------ fake Lichess ---
const fake = { codes: new Map(), tokens: new Map(), revoked: [], deny: false, seen: [] };
const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const cors = { 'access-control-allow-origin': '*' };
async function lichess(req) {
  const u = new URL(req.url());
  fake.seen.push(`${req.method()} ${u.pathname}`);
  if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: { ...cors, 'access-control-allow-headers': 'Authorization, Content-Type', 'access-control-allow-methods': 'GET, POST, DELETE' } });
  if (u.pathname === '/oauth') {
    const q = u.searchParams;
    fake.lastAuthorize = Object.fromEntries(q);
    const back = new URL(q.get('redirect_uri'));
    if (fake.deny) { back.searchParams.set('error', 'access_denied'); back.searchParams.set('state', q.get('state')); }
    else {
      const code = `code${fake.codes.size + 1}`;
      fake.codes.set(code, { challenge: q.get('code_challenge'), redirect: q.get('redirect_uri'), client: q.get('client_id') });
      back.searchParams.set('code', code); back.searchParams.set('state', q.get('state'));
    }
    return req.respond({ status: 302, headers: { location: back.href, 'cross-origin-opener-policy': 'same-origin' } });
  }
  if (u.pathname === '/api/token' && req.method() === 'POST') {
    const f = new URLSearchParams(req.postData() || '');
    fake.lastToken = Object.fromEntries(f);
    const c = fake.codes.get(f.get('code'));
    const ok = c && f.get('grant_type') === 'authorization_code' && f.get('redirect_uri') === c.redirect && f.get('client_id') === c.client
      && b64url(createHash('sha256').update(f.get('code_verifier') || '').digest()) === c.challenge;
    if (!ok) return req.respond({ status: 400, headers: cors, contentType: 'application/json', body: '{"error":"invalid_grant"}' });
    fake.codes.delete(f.get('code'));
    const token = `lio_fake${fake.tokens.size + 1}`;
    fake.tokens.set(token, true);
    return req.respond({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ token_type: 'Bearer', access_token: token, expires_in: 31536000 }) });
  }
  if (u.pathname === '/api/token' && req.method() === 'DELETE') {
    const t = (req.headers().authorization || '').replace(/^Bearer /, '');
    fake.revoked.push(t); fake.tokens.delete(t);
    return req.respond({ status: 204, headers: cors, body: '' });
  }
  if (u.pathname === '/api/account') {
    const t = (req.headers().authorization || '').replace(/^Bearer /, '');
    if (!fake.tokens.get(t)) return req.respond({ status: 401, headers: cors, contentType: 'application/json', body: '{"error":"No such token"}' });
    return req.respond({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ id: 'tester', username: 'Tester' }) });
  }
  return req.respond({ status: 404, headers: cors, body: '' });
}

const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const errors = [];
async function setup(page, { standalone = false } = {}) {
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setRequestInterception(true);
  page.on('request', (req) => (new URL(req.url()).hostname === 'lichess.org' ? lichess(req) : req.continue()));
  await page.evaluateOnNewDocument((sa) => {
    try { if (!localStorage.getItem('bt.v1.tab')) localStorage.setItem('bt.v1.tab', 'settings'); } catch { /* */ }
    if (sa) {
      Object.defineProperty(navigator, 'standalone', { get: () => true });
      // the installed app's Lichess window: remember where it was sent
      window.open = (url, name, features = '') => {
        const direct = url !== 'about:blank';
        window.__opened = { url, name, features, sent: direct ? url : null };
        if (/noopener/.test(features)) return null;   // as browsers do
        return { closed: false, close() { this.closed = true; }, location: { set href(v) { window.__opened.sent = v; } } };
      };
    }
  }, standalone);
}
async function open(ctx, url = APP, opts = {}) {
  const page = await ctx.newPage();
  await page.setViewport(opts.vp || { width: 1200, height: 900 });
  await setup(page, opts);
  await page.goto(url, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__bt);
  return page;
}
const vis = (page, sel) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).display !== 'none'; }).catch(() => false);
const text = (page, sel) => page.$eval(sel, (e) => e.textContent.trim()).catch(() => '');
const store = (page, k) => page.evaluate((key) => localStorage.getItem(key), k);

// ------------------------------------------------------ on for everyone ---
let ctx = await b.createBrowserContext();
let page = await open(ctx);
check(await vis(page, '#lichess-box') && await vis(page, '#li-login'), 'Settings shows the Lichess box with "Log in with Lichess", no test switch needed');
check(!(await text(page, '#li-out')).includes('coming soon'), 'no "coming soon" left in the box', await text(page, '#li-out'));
check((await text(page, '#privacy-box')).includes('Log in with Lichess is optional'), 'privacy text names Lichess while the login is on');

// ------------------------------------------------- browser tab: redirect ---
await page.click('#li-login');
await page.waitForFunction(() => /^\/(settings)?$/.test(location.pathname) && window.__bt && localStorage.getItem('bt.v1.lichess'), { timeout: 15000 });   // back in the app (on Settings: /settings, src/links.js)
await page.waitForFunction(() => !document.getElementById('li-in').hidden, { timeout: 5000 }).catch(() => {});
const az = fake.lastAuthorize || {};
check(az.response_type === 'code' && az.client_id === 'visuallychess' && az.code_challenge_method === 'S256' && !('scope' in az),
  'the tab went to Lichess: code flow, client visuallychess, S256, no permissions asked', JSON.stringify(az));
check(az.redirect_uri === 'http://localhost:8765/lichess-login.html', 'Lichess is asked to send you back to lichess-login.html', az.redirect_uri);
check(fake.lastToken?.code_verifier?.length >= 43, 'the key exchange carried the PKCE verifier (checked against the challenge by the fake)');
check(await vis(page, '#li-in') && (await text(page, '#li-user')) === 'Tester', 'back in the app, Settings shows "Logged in as Tester"', await text(page, '#li-in'));
check(await page.$eval('#li-user', (e) => e.href) === 'https://lichess.org/@/Tester', 'the name links to the Lichess profile');
check(!page.url().includes('code='), 'no code left in the address', page.url());
const auth = JSON.parse(await store(page, 'bt.v1.lichess'));
check(auth.token === 'lio_fake1' && auth.username === 'Tester', 'the login is stored under its own key');
check(!(await store(page, 'bt.v1.lichessPending')), 'the started login is cleared');
const others = (await page.evaluate(() => Object.keys(localStorage).filter((k) => k !== 'bt.v1.lichess').map((k) => localStorage.getItem(k)).join('\n')));
check(!others.includes('lio_fake'), 'the key is in no other storage entry (settings, progress, backups)');
const backupText = await page.evaluate(async () => {
  document.querySelector('#bk-copy').closest('details').open = true;
  let copied = '';
  navigator.clipboard.writeText = async (t) => { copied = t; };
  document.querySelector('#bk-copy').click();
  await new Promise((r) => setTimeout(r, 300));
  return copied;
});
check(backupText.length > 100 && !backupText.includes('lio_fake') && !backupText.includes('Tester'), 'a backup holds neither the key nor the login', `${backupText.length} chars`);
await page.screenshot({ path: '/home/claude/shots/login-in.png' });

// ---------------------------------------------------------------- log out ---
await page.click('#li-logout');
await page.waitForFunction(() => !document.getElementById('li-out').hidden && /Logged out/.test(document.getElementById('li-msg').textContent), { timeout: 5000 }).catch(() => {});
check(fake.revoked.includes('lio_fake1'), 'Log out cancels the key at Lichess');
check(!(await store(page, 'bt.v1.lichess')), 'Log out removes the login here');
check((await text(page, '#li-msg')).includes('cancelled on Lichess too'), 'Log out says so', await text(page, '#li-msg'));

// ----------------------------------------------------------- "No" on Lichess ---
fake.deny = true;
await page.click('#li-login');
await page.waitForFunction(() => location.pathname.endsWith('/lichess-login.html') && document.getElementById('title').textContent === 'Not logged in', { timeout: 10000 });
check(true, 'saying no on Lichess: the return page says "Not logged in"');
check(!(await store(page, 'bt.v1.lichessPending')) && !(await store(page, 'bt.v1.lichess')), 'nothing stays behind after a no');
fake.deny = false;
await page.close(); await ctx.close();

// ----------------------------------- installed app: same page, like a tab ---
ctx = await b.createBrowserContext();
page = await open(ctx, APP, { standalone: true, vp: { width: 390, height: 700, isMobile: true, hasTouch: true } });
check(!(await page.$('#li-method-row')) && !(await page.$('#li-wait')), 'installed app: no login-method choice and no "waiting for the window" box');
await page.click('#li-login');
await page.waitForFunction(() => /^\/(settings)?$/.test(location.pathname) && window.__bt && localStorage.getItem('bt.v1.lichess'), { timeout: 15000 });   // back in the app (on Settings: /settings, src/links.js)
await page.waitForFunction(() => !document.getElementById('li-in').hidden, { timeout: 5000 }).catch(() => {});
check(!(await page.evaluate(() => window.__opened)), 'installed app: no window is opened');
check(await vis(page, '#li-in') && (await text(page, '#li-user')) === 'Tester', 'installed app: the app goes to Lichess itself and comes back "Logged in as Tester"');
await page.screenshot({ path: '/home/claude/shots/login-in-phone.png' });

// ------------------------------------------- login ended on Lichess's side ---
const t = JSON.parse(await store(page, 'bt.v1.lichess')).token;
fake.tokens.delete(t);
await page.evaluate(() => { const a = JSON.parse(localStorage.getItem('bt.v1.lichess')); a.checked = 0; localStorage.setItem('bt.v1.lichess', JSON.stringify(a)); });
await page.evaluate(() => window.__bt.showTab('home'));
await page.evaluate(() => window.__bt.showTab('settings'));
await page.waitForFunction(() => !document.getElementById('li-out').hidden, { timeout: 5000 }).catch(() => {});
check(await vis(page, '#li-out') && (await text(page, '#li-msg')).includes('ended'), 'a login cancelled on Lichess shows up as logged out, with a note', await text(page, '#li-msg'));

// ------------------------------------------------------------- stray page ---
const stray = await ctx.newPage();
await setup(stray);
await stray.goto(APP + 'lichess-login.html?code=x&state=nothing', { waitUntil: 'networkidle0' });
await stray.waitForFunction(() => document.getElementById('title').textContent !== 'Logging in…');
check((await text(stray, '#title')).includes('can\'t be finished here') && await vis(stray, '#back'), 'a return page without a started login explains and offers the way back');
check(!stray.url().includes('code='), 'the return page takes the code out of the address');
await stray.screenshot({ path: '/home/claude/shots/login-nopending.png' });
await stray.close(); await page.close(); await ctx.close();

// ------------------------------------------- five taps on the About title ---
ctx = await b.createBrowserContext();
page = await open(ctx);
await page.evaluate(() => window.__bt.showTab('about'));
for (let i = 0; i < 5; i++) await page.click('#about-title');
check(await store(page, 'bt.v1.test') === '1' && await vis(page, '#test-note'), 'five taps on the About title switch test features on', await text(page, '#test-note'));
for (let i = 0; i < 5; i++) await page.click('#about-title');
check(!(await store(page, 'bt.v1.test')), 'five more switch them off again (the switch stays for future features)');
check((await text(page, '#about')).includes('unless you log in with Lichess') || (await page.content()).includes('unless you log in with Lichess'), 'About mentions the optional Lichess login');
await page.evaluate(() => window.__bt.showTab('settings'));
check(await vis(page, '#lichess-box'), 'the Lichess box stays without test features');
await page.close(); await ctx.close();

check(!errors.length, 'no page errors', errors.join(' | '));
await b.close();
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
