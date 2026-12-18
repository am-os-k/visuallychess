// Anonymous usage counts (Settings → Privacy in the app) and the private stats page (stats.html), in
// the sync function.
//
// { op: 'count', visit?, play?, low? } → { ok: true }
//   No login and no ID. A device sends `visit` once a day, the first time the app opens that day:
//     { new, week, month, dev: 'phone'|'tablet'|'computer', app: 'installed'|'browser', sync, beta, from? }
//     new: its first day ever; week / month: its first day this week / month (so the totals of a week
//     or month count each device once, without any ID); from: the website a new device came from
//     (only the domain, e.g. reddit.com).
//   and `play` when it leaves the app (or with the next visit), for what was done since its last report:
//     { <mode>: { n, ok, first, b: { <band>: [n, ok] } } }
//     n puzzles or games, ok of them solved (won), first: the device's first report of this mode today,
//     b: per rating band (1500 = 1500-1599; the puzzle's rating, or Maia's in games).
//   and `low` (with the next report, at most once a day per mode): { <mode>: <band> }, modes where the
//     device has every part of the puzzles and fewer than 30 unplayed ones are left near its rating
//     (the daily check mails about it, sync/alerts.js).
//   The function adds these to the day's totals in stats/<YYYY-MM>.json (UTC days) and keeps nothing
//   else: no IP address, no ID, nothing per device. The IP address is only used, hashed and in memory,
//   to stop one sender from inflating the numbers (COUNTS_PER_HOUR). Requests from bots are answered
//   but not counted.
//   stats/<YYYY-MM>.json = { v: 1, days: { <YYYY-MM-DD>: { visits, new, week, month, dev: {…}, app: {…},
//     sync, beta, from: { <domain>: n }, modes: { <mode>: { dev, n, ok, b: { <band>: [n, ok] } } },
//     lows?: { <mode>: { <band>: devices } } } } }
//
// { op: 'stats', key } → { months: { <YYYY-MM>: { v, days } }, feedback: [...], errors: [...] }
//   For the stats page: every month's totals, the feedback of the last 90 days (newest first) and the
//   errors of the last 30 days, with the secret STATS_KEY (wrong keys: at most 10 an hour per sender).
//
// Settings: STATS_KEY (secret, any long random text; the stats page asks for it once). Optional:
//   COUNTS_PER_HOUR (60). Months are read and written one request at a time, which is exact while the
//   function runs as one instance (its "max scale" is 1).
import { createHash, timingSafeEqual } from 'node:crypto';
import { listFeedback } from './feedback.js';
import { errorsSince } from './alerts.js';

export const STATS_SETTINGS = ['STATS_KEY'];
export const MODES = ['tactics', 'opening', 'blind', 'storm', 'streak', 'endgame', 'maia', 'memo', 'drills'];
export const LIMITS = { perHour: 60, badKeys: 10, n: 1000, bands: 40, from: 200, domain: 80 };
const DEV = ['phone', 'tablet', 'computer'], APP = ['installed', 'browser'];
const BOT = /bot|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|prerender|facebookexternalhit|embedly|python|curl|wget|httpclient|java\//i;
const env = (k, d = '') => process.env[k] || d;
const perHour = () => (Number(env('COUNTS_PER_HOUR')) > 0 ? Number(env('COUNTS_PER_HOUR')) : LIMITS.perHour);
const str = (v) => (typeof v === 'string' ? v : '');
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const int = (v, max) => (Number.isInteger(v) && v >= 0 && v <= max ? v : null);

/** stats/2026-12.json for the UTC month of t */
export const fileFor = (t) => `stats/${new Date(t).toISOString().slice(0, 7)}.json`;
const dayOf = (t) => new Date(t).toISOString().slice(0, 10);

// how often each sender (sha256 of the IP address, memory only) came in the last hour
const seen = new Map();
function tooOften(map, ip, max, now = Date.now()) {
  if (!ip) return false;
  const k = createHash('sha256').update(ip).digest('hex');
  const list = (map.get(k) || []).filter((t) => now - t < 60 * 60e3);
  if (list.length >= max) { map.set(k, list); return true; }
  list.push(now);
  if (map.size > 5000) map.clear();
  map.set(k, list);
  return false;
}

/** The website's domain, lower case and without www. (null if it isn't one). */
export function cleanDomain(v) {
  let d = str(v).trim().toLowerCase();
  if (!d) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//.test(d)) { try { d = new URL(d).hostname; } catch { return null; } }
  d = d.replace(/^www\./, '').replace(/\.$/, '');
  return d.length <= LIMITS.domain && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) ? d : null;
}

/** A rating band: a whole hundred from 0 to 3500, else null. */
const bandOk = (b) => (Number.isInteger(b) && b >= 0 && b <= 3500 && b % 100 === 0 ? b : null);

/** The visit part, checked: null if it isn't one. */
export function cleanVisit(v) {
  if (!isObj(v)) return null;
  return { new: v.new === true, week: v.week === true, month: v.month === true, dev: DEV.includes(v.dev) ? v.dev : null,
    app: APP.includes(v.app) ? v.app : null, sync: v.sync === true, beta: v.beta === true, from: v.new === true ? cleanDomain(v.from) : null };
}

/** The running-low part, checked: { <mode>: <band> } for known modes and bands only, else null. */
export function cleanLow(l) {
  if (!isObj(l)) return null;
  let low = null;
  for (const m of MODES) {
    const b = bandOk(l[m]);
    if (b != null) (low ||= {})[m] = b;
  }
  return low;
}

/** The play part, checked: only known modes, whole numbers in range, ok ≤ n. Null if nothing is left. */
export function cleanPlay(p) {
  if (!isObj(p)) return null;
  const out = {};
  for (const m of MODES) {
    const x = p[m];
    if (!isObj(x)) continue;
    const n = int(x.n, LIMITS.n), ok = int(x.ok, LIMITS.n);
    if (n == null || ok == null || ok > n || (n === 0 && x.first !== true)) continue;
    const b = {};
    if (isObj(x.b)) {
      for (const [k, v] of Object.entries(x.b).slice(0, LIMITS.bands)) {
        const band = bandOk(Number(k));
        if (band == null || !Array.isArray(v)) continue;
        const bn = int(v[0], LIMITS.n), bok = int(v[1], LIMITS.n);
        if (bn == null || bok == null || bok > bn || !bn) continue;
        b[band] = [bn, bok];
      }
    }
    out[m] = { n, ok, first: x.first === true, b };
  }
  return Object.keys(out).length ? out : null;
}

const blankDay = () => ({ visits: 0, new: 0, week: 0, month: 0, dev: {}, app: {}, sync: 0, beta: 0, from: {}, modes: {} });
const inc = (o, k, by = 1) => { o[k] = (o[k] || 0) + by; };

/** Add one report to a month's totals (changes and returns month). */
export function addTo(month, day, visit, play, low = null) {
  const d = (month.days[day] ||= blankDay());
  if (visit) {
    d.visits++;
    if (visit.new) d.new++;
    if (visit.week) d.week++;
    if (visit.month) d.month++;
    if (visit.dev) inc(d.dev, visit.dev);
    if (visit.app) inc(d.app, visit.app);
    if (visit.sync) d.sync++;
    if (visit.beta) d.beta++;
    if (visit.from) inc(d.from, visit.from in d.from || Object.keys(d.from).length < LIMITS.from ? visit.from : 'other');
  }
  for (const [m, band] of Object.entries(low || {})) inc(((d.lows ||= {})[m] ||= {}), band);
  for (const [m, x] of Object.entries(play || {})) {
    const s = (d.modes[m] ||= { dev: 0, n: 0, ok: 0, b: {} });
    if (x.first) s.dev++;
    s.n += x.n; s.ok += x.ok;
    for (const [band, [n, ok]] of Object.entries(x.b)) {
      const c = (s.b[band] ||= [0, 0]);
      c[0] += n; c[1] += ok;
    }
  }
  return month;
}

// one read-and-write at a time per month file
const locks = new Map();
async function oneAtATime(key, fn) {
  const before = locks.get(key) || Promise.resolve();
  const run = before.catch(() => {}).then(fn);
  locks.set(key, run);
  try { return await run; } finally { if (locks.get(key) === run) locks.delete(key); }
}
async function readMonth(storage, key) {
  const text = await storage.get(key);
  if (!text) return { v: 1, days: {} };
  try {
    const m = JSON.parse(text);
    if (m && m.v === 1 && isObj(m.days)) return m;
  } catch { /* a broken file starts again rather than stopping the counting */ }
  return { v: 1, days: {} };
}

export async function count(storage, req, ip = '', ua = '', now = Date.now()) {
  if (BOT.test(str(ua))) return [200, { ok: true }];
  const visit = cleanVisit(req.visit), play = cleanPlay(req.play), low = cleanLow(req.low);
  if (!visit && !play && !low) return [400, { error: 'empty' }];
  if (tooOften(seen, ip, perHour(), now)) return [429, { error: 'slow down' }];
  const key = fileFor(now);
  await oneAtATime(key, async () => {
    const month = addTo(await readMonth(storage, key), dayOf(now), visit, play, low);
    await storage.put(key, JSON.stringify(month));
  });
  return [200, { ok: true }];
}

function sameKey(a, b) {
  const x = Buffer.from(str(a)), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
const badKeys = new Map();

export async function stats(storage, req, ip = '', now = Date.now()) {
  const want = env('STATS_KEY');
  if (!want) return [503, { error: 'not set up', missing: STATS_SETTINGS }];
  // wrong keys: after 10 in an hour from one sender, nothing more is tried for that sender until it's over
  const k = createHash('sha256').update(ip || '').digest('hex');
  const fails = (badKeys.get(k) || []).filter((t) => now - t < 60 * 60e3);
  if (fails.length >= LIMITS.badKeys) return [429, { error: 'slow down' }];
  if (!sameKey(req.key, want)) {
    if (badKeys.size > 5000) badKeys.clear();
    badKeys.set(k, [...fails, now]);
    return [403, { error: 'key' }];
  }
  const months = {};
  for (const key of await storage.list('stats/')) {
    const m = /^stats\/(\d{4}-\d\d)\.json$/.exec(key);
    if (m) months[m[1]] = await readMonth(storage, key);
  }
  const feedback = await listFeedback(storage, now);
  const errors = await errorsSince(storage, new Date(now - 30 * 864e5).toISOString().slice(0, 10));
  return [200, { months, feedback, errors }];
}
