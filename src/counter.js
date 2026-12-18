// Anonymous usage counts (December 2026), so we know roughly how many people use the app and what they
// play. No ID and no cookie: once a day, the first time the app opens that day, it tells the sync
// function that it was used (new or returning, whether it's its first day this week / month, phone,
// tablet or computer, installed app or browser, sync on, beta), and when you leave the app it reports
// how many puzzles or games were done per mode since the last report, per 100-point rating band. A new
// device also says which website it came from (the domain only), and a mode that runs out of puzzles
// near the device's rating (with every part of its puzzles downloaded) is named with its rating band,
// at most once a day, so new puzzles can be added there (the daily check mails about it). The function
// keeps only the day's totals (sync/stats.js). On the device only the last report's dates are kept
// (KEY), with what is waiting to be sent.
//
// Not counted: the claude.ai preview (a frame), automated browsers and local test servers (unless
// localStorage 'bt.test.count' is set, test-counter.mjs), bots, and devices where Settings → Advanced →
// "Don't count this device" is on (KEY_OFF).
import { SYNC_URL } from './sync.js';

const KEY = 'bt.v1.count', KEY_OFF = 'bt.v1.nocount';
export const MODES = ['tactics', 'opening', 'blind', 'storm', 'streak', 'endgame', 'maia', 'memo', 'drills'];
const BOT = /bot|crawl|spider|slurp|headless|lighthouse|pagespeed|prerender/i;

const pad = (n) => String(n).padStart(2, '0');
/** local date: 2026-12-17 */
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const monthKey = (d = new Date()) => dayKey(d).slice(0, 7);
/** ISO week of the local date: 2026-W51 */
export function weekKey(d = new Date()) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const wd = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - wd);
  const y = t.getUTCFullYear(), w = Math.ceil(((t - Date.UTC(y, 0, 1)) / 864e5 + 1) / 7);
  return `${y}-W${pad(w)}`;
}
/** 1534 → 1500 (the band 1500–1599) */
export const bandOf = (r) => (Number.isFinite(r) && r > 0 ? Math.min(3500, Math.floor(r / 100) * 100) : null);

const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; } };
const write = (s) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage off: nothing kept */ } };
const flag = (k) => { try { return !!localStorage.getItem(k); } catch { return false; } };

export const countingOff = () => flag(KEY_OFF);
export function setCountingOff(off) {
  try { if (off) localStorage.setItem(KEY_OFF, '1'); else localStorage.removeItem(KEY_OFF); } catch { /* storage off */ }
  if (off) on = false;   // (switched back on: counting starts again the next time the app opens)
}

/** Does this page count at all? */
function counts() {
  if (!SYNC_URL || typeof fetch !== 'function' || countingOff()) return false;
  const test = flag('bt.test.count');
  try { if (window.top !== window.self) return false; } catch { return false; }   // the claude.ai preview
  if (!test && (navigator.webdriver || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) || location.protocol === 'file:')) return false;
  return test || !BOT.test(navigator.userAgent || '');   // (headless test browsers call themselves HeadlessChrome)
}

function device() {
  const coarse = !!window.matchMedia?.('(pointer: coarse)').matches;
  const small = Math.min(screen.width || 0, screen.height || 0) < 600;
  return coarse ? (small ? 'phone' : 'tablet') : 'computer';
}
function referrer() {
  try {
    const u = new URL(document.referrer);
    return /^https?:$/.test(u.protocol) && u.hostname !== location.hostname ? u.hostname : '';
  } catch { return ''; }
}

let env = { firstVisit: false, installed: () => false, synced: () => false, beta: () => false };
let on = false, sending = false;

/** What is waiting: the visit (if today's isn't sent yet) and the play report. Null if nothing. */
function payload(s, now = new Date()) {
  const day = dayKey(now), out = { op: 'count' };
  if (s.d !== day) {
    out.visit = { new: !s.d && !!s.fresh, week: s.w !== weekKey(now), month: s.m !== monthKey(now), dev: device(),
      app: env.installed() ? 'installed' : 'browser', sync: !!env.synced(), beta: !!env.beta() };
    if (out.visit.new && s.from) out.visit.from = s.from;
  }
  const used = s.used?.d === day ? s.used.m : [];
  const play = {};
  for (const [m, x] of Object.entries(s.pend || {})) if (x.n > 0) play[m] = { ...x, first: !used.includes(m) };
  if (Object.keys(play).length) out.play = play;
  if (s.low && Object.keys(s.low).length) out.low = { ...s.low };
  return out.visit || out.play || out.low ? out : null;
}
/** After a report went out: remember its dates, forget what it carried. */
function sent(s, body, now = new Date()) {
  const day = dayKey(now);
  if (body.visit) { s.d = day; s.w = weekKey(now); s.m = monthKey(now); delete s.fresh; delete s.from; }
  if (body.play) {
    if (s.used?.d !== day) s.used = { d: day, m: [] };
    for (const m of Object.keys(body.play)) {
      if (!s.used.m.includes(m)) s.used.m.push(m);
      const p = s.pend?.[m], b = body.play[m];
      if (!p) continue;
      // anything played while it was on its way stays for the next report
      p.n -= b.n; p.ok -= b.ok;
      for (const [k, [n, ok]] of Object.entries(b.b || {})) { if (p.b[k]) { p.b[k][0] -= n; p.b[k][1] -= ok; if (p.b[k][0] <= 0) delete p.b[k]; } }
      if (p.n <= 0) delete s.pend[m];
    }
  }
  if (body.low) {
    if (s.lowDone?.d !== day) s.lowDone = { d: day, m: [] };
    for (const [m, band] of Object.entries(body.low)) {
      if (!s.lowDone.m.includes(m)) s.lowDone.m.push(m);
      if (s.low?.[m] === band) delete s.low[m];
    }
    if (s.low && !Object.keys(s.low).length) delete s.low;
  }
  write(s);
}

/** Send what is waiting now (fetch; at the start and when the page shows again). */
async function report() {
  if (!on || sending) return;
  const s = read() || {};
  const body = payload(s);
  if (!body) return;
  sending = true;
  try {
    const res = await fetch(SYNC_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body), keepalive: true });
    // 400: the function didn't want it (e.g. it doesn't know counting yet): don't send it again
    if (res.ok || res.status === 400) sent(read() || s, body);
  } catch { /* offline: it goes with the next report */ }
  sending = false;
}
/** Leaving the page: what was played, with sendBeacon (it gets through as the page goes). */
function leave() {
  if (!on || sending) return;
  const s = read() || {};
  const body = payload(s);
  if (!body || !(body.play || body.low)) return;   // a visit alone waits for the next start
  try {
    if (navigator.sendBeacon?.(SYNC_URL, JSON.stringify(body))) sent(s, body);   // (a string goes as text/plain)
  } catch { /* it goes with the next report */ }
}

/**
 * Start counting (once, at app start).
 * @param {{ firstVisit: boolean, installed: () => boolean, synced: () => boolean, beta: () => boolean }} o
 */
export function initCounter(o) {
  env = { ...env, ...o };
  on = counts();
  if (!on) return;
  const s = read();
  if (!s) write({ fresh: !!env.firstVisit, from: env.firstVisit ? referrer() : '' });   // remembered until the first visit is sent
  report();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') leave(); else report(); });
  window.addEventListener('pagehide', leave);
  window.addEventListener('online', report);
}

/**
 * A puzzle or game finished: add it to what the next report carries.
 * @param {string} mode one of MODES; @param {number|null} rating the puzzle's (or Maia's) rating; @param {boolean} ok solved / won
 */
export function played(mode, rating, ok) {
  if (!on || !MODES.includes(mode)) return;
  const s = read() || {};
  const p = ((s.pend ||= {})[mode] ||= { n: 0, ok: 0, b: {} });
  if (p.n >= 1000) return;   // (the function takes at most 1,000 at a time)
  p.n++; if (ok) p.ok++;
  const band = bandOf(rating);
  if (band != null) { const c = (p.b[band] ||= [0, 0]); c[0]++; if (ok) c[1]++; }
  write(s);
}

/** Is a running-low report for this mode still wanted today? (Saves the check when it isn't.) */
export function lowWanted(mode) {
  if (!on || !MODES.includes(mode)) return false;
  const s = read() || {};
  return !(s.lowDone?.d === dayKey() && s.lowDone.m.includes(mode)) && !(s.low && mode in s.low);
}
/**
 * A mode runs out of puzzles near this device's rating with every part downloaded: the next report
 * says so (the mode and the rating band), at most once a day per mode.
 * @param {string} mode one of MODES; @param {number} rating the rating the puzzles are picked near
 */
export function runningLow(mode, rating) {
  const band = bandOf(rating);
  if (band == null || !lowWanted(mode)) return;
  const s = read() || {};
  (s.low ||= {})[mode] = band;
  write(s);
}
