// Log in with Lichess: OAuth 2 authorization code with PKCE. Lichess needs no app registration
// and no secret, so this runs on the static site. We ask for no permissions at all: the login
// only tells the app who you are (your Lichess username). The key Lichess hands out stays in this
// browser (localStorage, its own entry), so it is never part of backup files.
//
// Two ways to reach Lichess:
//  - in a browser tab: the tab itself goes to Lichess and comes back (lichess-login.html, then the app);
//  - in an installed app (iPhone home screen, Mac Dock, …): Lichess opens in a window of the app's
//    own, opened straight from the tap with Lichess's address and no link back to the app
//    (noopener). lichess-login.html finishes there and tells the app. (December 2026, being tested:
//    the first version opened a blank window and then sent it to Lichess; Safari's app windows then
//    sent "Origin: null" and Lichess refused the login with "Cross origin request forbidden".)
//    While testing, an installed app can use the browser tab's way instead ("Same page", see
//    loginMethod), in case its own window keeps failing.
// The result never relies on a link between the windows (Lichess's pages cut it anyway with
// Cross-Origin-Opener-Policy): it travels through localStorage and a BroadcastChannel.
import { assertOnline } from './net.js';

export const LICHESS = 'https://lichess.org';
export const CLIENT_ID = 'visuallychess';
export const KEY_AUTH = 'bt.v1.lichess';
export const KEY_PENDING = 'bt.v1.lichessPending';
export const KEY_METHOD = 'bt.v1.loginMethod';   // installed apps, while testing: 'window' (default) or 'page'
const CHANNEL = 'vc-lichess';
const PENDING_MAX = 30 * 60e3;       // a login started more than 30 minutes ago is not finished any more

const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomString = (n) => b64url(crypto.getRandomValues(new Uint8Array(n)));
export async function challengeOf(verifier) {
  return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
}

const read = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const write = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage off */ } };

/** { token, id, username, at, checked } or null */
export function loadAuth() {
  const a = read(KEY_AUTH);
  return a && typeof a.token === 'string' && a.username ? a : null;
}
export function readPending() {
  const p = read(KEY_PENDING);
  return p && p.state && p.verifier && Date.now() - (p.at || 0) < PENDING_MAX ? p : null;
}
export function cancelPending() { write(KEY_PENDING, null); }

/** Tell other windows and tabs of the app (they also see the storage change). */
function announce(type) {
  try { const bc = new BroadcastChannel(CHANNEL); bc.postMessage({ type }); bc.close(); } catch { /* not available */ }
}
/** Call fn whenever the login changes in another window or tab; returns a function that stops listening. */
export function onAuthChange(fn) {
  let bc = null;
  try { bc = new BroadcastChannel(CHANNEL); bc.onmessage = () => fn(); } catch { /* not available */ }
  const onStorage = (e) => { if (e.key === KEY_AUTH || e.key === KEY_PENDING || e.key === null) fn(); };
  window.addEventListener('storage', onStorage);
  return () => { bc?.close(); window.removeEventListener('storage', onStorage); };
}

export const isInstalledApp = () => !!(window.matchMedia?.('(display-mode: standalone)').matches
  || window.matchMedia?.('(display-mode: minimal-ui)').matches || navigator.standalone);
/** The app's own address (the folder index.html is in) and the page Lichess sends you back to. */
export const appUrl = (from = location.href) => new URL('./', from).href;
export const returnUrl = (from = location.href) => new URL('lichess-login.html', appUrl(from)).href;

/** How an installed app reaches Lichess while this is tested: 'window' (its own window) or 'page'
 *  (the app itself goes to Lichess and comes back, like a browser tab). Kept per device and app. */
export function loginMethod() { return read(KEY_METHOD) === 'page' ? 'page' : 'window'; }
export function setLoginMethod(m) { write(KEY_METHOD, m === 'page' ? 'page' : null); }

// The next login's secrets, made ahead: the window has to open during the tap itself, with
// Lichess's address already complete (the challenge takes a moment to compute).
let prepared = null;
export function prepareLogin() {
  const verifier = randomString(48), state = randomString(16);
  return challengeOf(verifier).then((challenge) => { prepared = { verifier, state, challenge }; return prepared; })
    .catch(() => null);
}
if (typeof crypto !== 'undefined' && crypto.subtle) prepareLogin();
function oauthUrl({ state, challenge }, redirect) {
  const q = new URLSearchParams({ response_type: 'code', client_id: CLIENT_ID, redirect_uri: redirect,
    code_challenge_method: 'S256', code_challenge: challenge, state });
  return `${LICHESS}/oauth?${q}`;
}

/**
 * Start logging in. Call it straight from the tap or click: an installed app may only open its
 * Lichess window during that tap. Resolves to 'window' (Lichess opened in a window of its own) or
 * 'redirect' (this tab is on its way to Lichess).
 */
export function startLogin() {
  assertOnline();
  const own = isInstalledApp() && loginMethod() === 'window';
  const redirect = returnUrl();
  const ready = prepared;
  prepared = null;
  prepareLogin();                                  // for a next try
  if (own && ready) {
    write(KEY_PENDING, { state: ready.state, verifier: ready.verifier, redirect, mode: 'window', at: Date.now() });
    window.open(oauthUrl(ready, redirect), '_blank', 'noopener');
    return Promise.resolve('window');
  }
  // not prepared yet (only right after the app opened): the old way, a blank window sent on after
  const w = own ? window.open('about:blank', '_blank') : null;   // null: blocked, or a browser tab
  const mode = w ? 'window' : 'redirect';
  return (async () => {
    try {
      const p = ready || await prepareLogin();
      if (!p) throw new Error('no secure random numbers here');
      write(KEY_PENDING, { state: p.state, verifier: p.verifier, redirect, mode, at: Date.now() });
      const url = oauthUrl(p, redirect);
      if (w) w.location.href = url; else location.assign(url);
      return mode;
    } catch (e) { try { w?.close(); } catch { /* gone */ } throw e; }
  })();
}

async function account(token) {
  const res = await fetch(`${LICHESS}/api/account`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) { const e = new Error(`HTTP ${res.status}`); e.status = res.status; throw e; }
  const a = await res.json();
  if (!a?.username) throw new Error('no username');
  return { id: a.id || a.username.toLowerCase(), username: a.username };
}

/**
 * On lichess-login.html: finish the login with the code Lichess put in the address.
 * Resolves to { ok: true, username, mode } or { ok: false, error, mode?, status? } with error
 * 'denied' (you said no on Lichess), 'nopending' (no login was started in this browser storage),
 * 'token' / 'account' (Lichess refused, see status) or 'network'.
 */
export async function finishLogin(params = new URLSearchParams(location.search)) {
  const pending = readPending();
  const mode = pending?.mode;
  const matches = !!pending && pending.state === params.get('state');
  const fail = (error, status) => { if (matches) cancelPending(); announce('pending'); return { ok: false, error, status, mode }; };
  if (params.get('error')) return fail('denied');
  const code = params.get('code');
  if (!matches || !code) return { ok: false, error: 'nopending', mode };
  let token;
  try {
    const res = await fetch(`${LICHESS}/api/token`, { method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: pending.verifier,
        redirect_uri: pending.redirect, client_id: CLIENT_ID }) });
    if (!res.ok) return fail('token', res.status);
    token = (await res.json())?.access_token;
    if (!token) return fail('token');
  } catch { return fail('network'); }
  let who;
  try { who = await account(token); } catch (e) { return fail(e.status ? 'account' : 'network', e.status); }
  const now = Date.now();
  write(KEY_AUTH, { token, ...who, at: now, checked: now });
  cancelPending();
  announce('login');
  return { ok: true, username: who.username, mode };
}

/**
 * Is the login still good? Asks Lichess at most once a day (every time with force). Resolves to
 * 'ok', 'ended' (expired or cancelled on Lichess: logged out here too), 'unknown' (no connection)
 * or null (not logged in).
 */
export async function checkAuth({ force = false } = {}) {
  const a = loadAuth();
  if (!a) return null;
  if (!force && Date.now() - (a.checked || 0) < 86400e3) return 'ok';
  try { assertOnline(); } catch { return 'unknown'; }
  try {
    const who = await account(a.token);
    if (loadAuth()?.token === a.token) write(KEY_AUTH, { ...a, ...who, checked: Date.now() });
    return 'ok';
  } catch (e) {
    if (e.status === 401) { if (loadAuth()?.token === a.token) { write(KEY_AUTH, null); announce('logout'); } return 'ended'; }
    return 'unknown';
  }
}

/** Log out here and cancel the login at Lichess. Resolves to true when Lichess confirmed it. */
export async function logout() {
  const a = loadAuth();
  write(KEY_AUTH, null);
  announce('logout');
  if (!a) return true;
  try {
    assertOnline();
    const res = await fetch(`${LICHESS}/api/token`, { method: 'DELETE', headers: { Authorization: `Bearer ${a.token}` } });
    return res.ok || res.status === 401;
  } catch { return false; }
}
