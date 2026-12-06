// Sync between devices for people logged in with Lichess (src/lichess.js). The server
// (sync/handler.js, a Scaleway function in Paris) keeps one merged copy per Lichess account;
// each device sends what's new and merges back what other devices added, with the same merge as
// backup files. Local-first: the device keeps its full progress, the server copy is only a copy.
//
// When: when the app comes to the front, when it goes to the background (small sends travel even
// if the page is frozen right after), a few minutes after new results while you train, and with
// "Sync now". Settings stay on each device; saved opening lines travel along (kept from both sides).
import { loadAuth, checkAuth } from './lichess.js';
import { net } from './net.js';
import { progressSince } from './progress-model.js';

export const SYNC_URL = typeof __SYNC_URL__ !== 'undefined' ? __SYNC_URL__ : '';
const KEY = 'bt.v1.sync';
const SOON = 3 * 60e3;          // after new results: send them within about 3 minutes
const MARGIN = 10 * 60e3;       // send results from a little before the last sync, in case of clock jumps
const KEEPALIVE_MAX = 60e3;     // bytes: what a page that is being closed may still send (browser limit 64 KB)

const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const write = (s) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage off */ } };

/**
 * getProgress(): this device's progress; getLines(): saved opening lines;
 * apply(data, lines): merge what came from the server (data may be null); onChange(): re-render.
 */
export function createSync({ getProgress, getLines, apply, onChange = () => {} }) {
  let st = read();               // { on, user, epoch, rev, at, ok, err }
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
    full = full || !st.epoch;
    const body = { token: a.token, op: 'sync', epoch: st.epoch || null, base: st.rev || null, full,
      data: full ? p : progressSince(p, (st.at || 0) - MARGIN), lines: getLines() };
    const text = JSON.stringify(body);
    dirty = false;
    let res;
    try {
      res = await fetch(SYNC_URL, { method: 'POST', body: text, keepalive: keepalive && text.length < KEEPALIVE_MAX,
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' } });
    } catch { dirty = true; st.err = 'network'; save(); return 'network'; }
    if (res.status === 409 && !full) return run({ full: true });                  // the server copy is new: send everything
    if (res.status === 401) { dirty = true; await checkAuth({ force: true }); st.err = 'login'; save(); return 'login'; }
    if (!res.ok) { dirty = true; st.err = `server ${res.status}`; save(); return 'error'; }
    const r = await res.json();
    if (loadAuth()?.id !== st.user) return 'off';                                  // logged out meanwhile
    const result = apply(r.data || null, r.lines || []);
    Object.assign(st, { epoch: r.epoch, rev: r.rev, at: startedAt, ok: Date.now(), err: null });
    save();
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
