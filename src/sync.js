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
// combined copy of everything, which replaces the packages it covers. The first protocol-2 sync of a
// device sends everything once. A sync function from before protocol 2 answers "op" to it: then the
// device uses the old protocol (op 'sync', one merged copy kept by the server) and tries again later.
import { loadAuth, checkAuth } from './lichess.js';
import { net } from './net.js';
import { progressSince, withoutRatings, mergeProgress, normaliseProgress, unionSavedLines, MODEL } from './progress-model.js';

export const SYNC_URL = typeof __SYNC_URL__ !== 'undefined' ? __SYNC_URL__ : '';
const KEY = 'bt.v1.sync';
const SOON = 3 * 60e3;          // after new results: send them within about 3 minutes
const MARGIN = 10 * 60e3;       // send results from a little before the last sync, in case of clock jumps
const KEEPALIVE_MAX = 60e3;     // bytes: what a page that is being closed may still send (browser limit 64 KB)
const OLD_RETRY = 15 * 60e3;     // with a sync function from before protocol 2: try protocol 2 again after 15 minutes
// How progress is stored (MODEL, progress-model.js), sent as fv: the server takes a combined copy only
// from a device with a MODEL at least as new as the packages it replaces. After an update that raises
// MODEL a device fetches everything once more, in case its older build left out what it didn't know.
const hasContent = (x) => (Array.isArray(x) ? x.length > 0 : x && typeof x === 'object' ? Object.values(x).some(hasContent) : false);
const fingerprint = (p, lines) => { const t = `${p.clearedAt}|${(p.del || []).length}|${JSON.stringify(lines)}`; let h = 0; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return h; };

const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const write = (s) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage off */ } };

/**
 * getProgress(): this device's progress; getLines(): saved opening lines;
 * apply(data, lines): merge what came from the server (data may be null); onChange(): re-render.
 */
export function createSync({ getProgress, getLines, apply, onChange = () => {} }) {
  let st = read();               // { on, user, epoch, have, model, compact, sig, at, ok, err; old protocol: rev, old }
  let busy = null, timer = 0, dirty = false;
  // Memorisation games the server has already: a folder of hundreds of games (~0.5 KB each) goes out
  // once, not again with every sync within MARGIN of adding it. Only for as long as the page is open.
  let hasGames = new Set();
  const save = () => { write(st); onChange(); };
  const enabled = () => !!SYNC_URL && !!loadAuth() && st.on !== false && !net.offline;

  /** Make sure the stored sync state belongs to the account that is logged in now. */
  function forAccount() {
    const a = loadAuth();
    if (a && st.user !== a.id) { st = { on: st.on, user: a.id }; hasGames = new Set(); write(st); }
    return a;
  }

  const post = (body, keepalive) => {
    const text = JSON.stringify(body);
    return fetch(SYNC_URL, { method: 'POST', body: text, keepalive: keepalive && text.length < KEEPALIVE_MAX,
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' } });
  };
  /** The answer to a request that went wrong ('login', 'error'), or null when it went well. */
  async function failed(res) {
    if (res.status === 401) { dirty = true; await checkAuth({ force: true }); st.err = 'login'; save(); return 'login'; }
    if (!res.ok) { dirty = true; st.err = `server ${res.status}`; save(); return 'error'; }
    return null;
  }

  async function run({ keepalive = false, full = false } = {}) {
    const a = forAccount();
    if (!a || !SYNC_URL) return 'off';
    if (st.old && Date.now() - st.old < OLD_RETRY) return runOld(a, { keepalive, full });
    const startedAt = Date.now();
    const p = getProgress();
    if (st.model !== MODEL) { if (st.have != null) st.have = 0; st.model = MODEL; }   // stored differently now: get everything once more
    full = full || !st.epoch;
    const all = full || st.have == null;   // first protocol-2 sync on this device: send everything once
    const lines = getLines(), sig = fingerprint(p, lines);
    const data = all ? withoutRatings(p) : progressSince(p, (st.at || 0) - MARGIN);
    if (!all && data.mygames) { data.mygames = data.mygames.filter((x) => !hasGames.has(x.u)); if (!data.mygames.length) delete data.mygames; }
    const body = { token: a.token, op: 'sync2', epoch: st.epoch || null, have: st.have || 0, fv: MODEL, full };
    // a package only when something is new (results, a reset, deletions, saved lines)
    if (all || hasContent({ ...data, del: [] }) || sig !== st.sig) body.pkg = { data, lines };
    if (st.compact && !keepalive && !all && st.have) body.base = { upTo: st.have, pkg: { data: withoutRatings(p), lines } };
    dirty = false;
    let res;
    try { res = await post(body, keepalive); } catch { dirty = true; st.err = 'network'; save(); return 'network'; }
    if (res.status === 409 && !full) return run({ keepalive, full: true });       // the server copy is new: send everything
    if (res.status === 400 && (await res.clone().json().catch(() => ({}))).error === 'op') {
      st.old = Date.now();                    // a sync function from before protocol 2
      return runOld(a, { keepalive, full });
    }
    const bad = await failed(res);
    if (bad) return bad;
    const r = await res.json();
    if (loadAuth()?.id !== st.user) return 'off';                                  // logged out meanwhile
    // what the other devices sent: merged here into one, then into this device's progress
    let got = null, gotLines = [];
    for (const x of [r.base, ...(Array.isArray(r.pkgs) ? r.pkgs : [])]) {
      if (!x || typeof x !== 'object') continue;
      if (x.data && typeof x.data === 'object') got = got ? mergeProgress(got, normaliseProgress(x.data)) : normaliseProgress(x.data);
      if (Array.isArray(x.lines)) gotLines = unionSavedLines(gotLines, x.lines);
    }
    if (r.epoch !== st.epoch) hasGames = new Set();
    for (const x of [...(body.pkg?.data.mygames || []), ...(got?.mygames || [])]) hasGames.add(x.u);
    const result = apply(got, gotLines);
    Object.assign(st, { epoch: r.epoch, have: r.seq, compact: !!r.compact, sig, at: startedAt, ok: Date.now(), err: null });
    delete st.rev; delete st.old;   // protocol 1
    save();
    if (r.compact && !keepalive) soon();   // send the combined copy with the next sync
    return result || 'ok';
  }

  /** Protocol 1, for a sync function from before protocol 2: the server merges and keeps one copy. */
  async function runOld(a, { keepalive = false, full = false } = {}) {
    const startedAt = Date.now();
    const p = getProgress();
    full = full || !st.epoch;
    const body = { token: a.token, op: 'sync', epoch: st.epoch || null, base: st.rev || null, full,
      data: withoutRatings(full ? p : progressSince(p, (st.at || 0) - MARGIN)), lines: getLines() };
    dirty = false;
    let res;
    try { res = await post(body, keepalive); } catch { dirty = true; st.err = 'network'; save(); return 'network'; }
    if (res.status === 409 && !full) return runOld(a, { keepalive, full: true });
    const bad = await failed(res);
    if (bad) return bad;
    const r = await res.json();
    if (loadAuth()?.id !== st.user) return 'off';
    const result = apply(r.data || null, r.lines || []);
    // have stays unknown, so the first protocol-2 sync sends everything (the old function's copy may
    // have left out kinds of results it didn't know, such as drill scores)
    Object.assign(st, { epoch: r.epoch, rev: r.rev, at: startedAt, ok: Date.now(), err: null });
    delete st.have; delete st.compact;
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
