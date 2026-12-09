// Sync between devices for people logged in with Lichess (src/lichess.js). The server
// (sync/handler.js, a Scaleway function in Paris) keeps one merged copy per Lichess account;
// each device sends what's new and merges back what other devices added, with the same merge as
// backup files. Local-first: the device keeps its full progress, the server copy is only a copy.
//
// When: when the app comes to the front, when it goes to the background (small sends travel even
// if the page is frozen right after), a few minutes after new results while you train, and with
// "Sync now". Settings stay on each device; saved opening lines travel along (kept from both sides).
//
// Protocol 2 (December 2026, sync/handler.js): the server stores what a device sends as a sealed
// package { data, lines } and returns the packages this device hasn't had (have = the last one it
// merged); the merging happens here. When the server asks (compact), the next sync also sends a
// combined copy of everything, which replaces the packages it covers.
import { loadAuth, checkAuth } from './lichess.js';
import { net } from './net.js';
import { progressSince, withoutRatings, mergeProgress, normaliseProgress, unionSavedLines } from './progress-model.js';

export const SYNC_URL = typeof __SYNC_URL__ !== 'undefined' ? __SYNC_URL__ : '';
const KEY = 'bt.v1.sync';
const SOON = 3 * 60e3;          // after new results: send them within about 3 minutes
const MARGIN = 10 * 60e3;       // send results from a little before the last sync, in case of clock jumps
const KEEPALIVE_MAX = 60e3;     // bytes: what a page that is being closed may still send (browser limit 64 KB)
// This app build. A newer build understands everything older ones stored, so the server takes a
// combined copy only from a build at least as new as the packages it replaces. After an app update
// a device fetches everything once more, in case its older build left out what it didn't know.
const FV = Number(typeof __BUILD__ !== 'undefined' ? __BUILD__ : 0) || 0;
const hasContent = (x) => (Array.isArray(x) ? x.length > 0 : x && typeof x === 'object' ? Object.values(x).some(hasContent) : false);
const fingerprint = (p, lines) => { const t = `${p.clearedAt}|${(p.del || []).length}|${JSON.stringify(lines)}`; let h = 0; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return h; };

const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const write = (s) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage off */ } };

/**
 * getProgress(): this device's progress; getLines(): saved opening lines;
 * apply(data, lines): merge what came from the server (data may be null); onChange(): re-render.
 */
export function createSync({ getProgress, getLines, apply, onChange = () => {} }) {
  let st = read();               // { on, user, epoch, have, fv, compact, sig, at, ok, err }
  let busy = null, timer = 0, dirty = false;
  const save = () => { write(st); onChange(); };
  const enabled = () => !!SYNC_URL && !!loadAuth() && st.on !== false && !net.offline;

  /** Make sure the stored sync state belongs to the account that is logged in now. */
  function forAccount() {
    const a = loadAuth();
    if (a && st.user !== a.id) { st = { on: st.on, user: a.id }; write(st); }
    return a;
  }

  async function run({ keepalive = false, full = false } = {}) {
    const a = forAccount();
    if (!a || !SYNC_URL) return 'off';
    const startedAt = Date.now();
    const p = getProgress();
    if (st.fv !== FV) { st.have = 0; st.fv = FV; }   // app updated: get everything once more
    full = full || !st.epoch;
    const lines = getLines(), sig = fingerprint(p, lines);
    const data = full ? withoutRatings(p) : progressSince(p, (st.at || 0) - MARGIN);
    const body = { token: a.token, op: 'sync2', epoch: st.epoch || null, have: st.have || 0, fv: FV, full };
    // a package only when something is new (results, a reset, deletions, saved lines)
    if (full || hasContent({ ...data, del: [] }) || sig !== st.sig) body.pkg = { data, lines };
    if (st.compact && !keepalive && !full && st.have) body.base = { upTo: st.have, pkg: { data: withoutRatings(p), lines } };
    const text = JSON.stringify(body);
    dirty = false;
    let res;
    try {
      res = await fetch(SYNC_URL, { method: 'POST', body: text, keepalive: keepalive && text.length < KEEPALIVE_MAX,
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' } });
    } catch { dirty = true; st.err = 'network'; save(); return 'network'; }
    if (res.status === 409 && !full) return run({ keepalive, full: true });       // the server copy is new: send everything
    if (res.status === 401) { dirty = true; await checkAuth({ force: true }); st.err = 'login'; save(); return 'login'; }
    if (!res.ok) { dirty = true; st.err = `server ${res.status}`; save(); return 'error'; }
    const r = await res.json();
    if (loadAuth()?.id !== st.user) return 'off';                                  // logged out meanwhile
    // what the other devices sent: merged here into one, then into this device's progress
    let got = null, gotLines = [];
    for (const x of [r.base, ...(Array.isArray(r.pkgs) ? r.pkgs : [])]) {
      if (!x || typeof x !== 'object') continue;
      if (x.data && typeof x.data === 'object') got = got ? mergeProgress(got, normaliseProgress(x.data)) : normaliseProgress(x.data);
      if (Array.isArray(x.lines)) gotLines = unionSavedLines(gotLines, x.lines);
    }
    const result = apply(got, gotLines);
    Object.assign(st, { epoch: r.epoch, have: r.seq, compact: !!r.compact, sig, at: startedAt, ok: Date.now(), err: null });
    delete st.rev;   // protocol 1
    save();
    if (r.compact && !keepalive) soon();   // send the combined copy with the next sync
    return result || 'ok';
  }

  /** Sync now (or join the sync that is already running). */
  function now(opts) {
    clearTimeout(timer); timer = 0;
    if (!enabled() && !opts?.force) return Promise.resolve('off');
    if (!busy) { busy = run(opts).finally(() => { busy = null; onChange(); if (dirty) soon(); }); onChange(); }
    return busy;
  }
  /** New results were saved: send them within a few minutes. */
  function soon() {
    dirty = true;
    if (!enabled() || timer) return;
    timer = setTimeout(() => { timer = 0; now(); }, SOON);
  }

  // when the app comes to the front (and when it opens); when it goes to the background
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { if (Date.now() - (st.ok || 0) > 30e3) now(); }
    else if (dirty && st.epoch) now({ keepalive: true });
  });
  window.addEventListener('online', () => { if (dirty || st.err) now(); });

  return {
    now, soon,
    get busy() { return !!busy; },
    get state() { return { configured: !!SYNC_URL, on: st.on !== false, at: st.ok || 0, err: st.err || null, epoch: st.epoch || null }; },
    setOn(on) { st.on = !!on; save(); if (on) now(); },
    /** Forget this device's sync state (log out): the next login starts with a full send. */
    forget() { clearTimeout(timer); timer = 0; st = { on: st.on }; dirty = false; save(); },
    /** Delete the copy on the server. */
    async deleteRemote() {
      const a = forAccount();
      if (!a || !SYNC_URL) return false;
      const res = await fetch(SYNC_URL, { method: 'POST', body: JSON.stringify({ token: a.token, op: 'delete' }),
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' } });
      if (!res.ok) throw new Error(res.status === 401 ? 'your Lichess login ended' : `server ${res.status}`);
      st = { on: false, user: a.id }; save();
      return true;
    },
  };
}
