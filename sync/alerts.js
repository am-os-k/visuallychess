// What the daily check (op 'digest', sync/feedback.js) looks at besides feedback, and the "Problems"
// part of the stats page:
// - errors: every request that fails with a server error adds one to alerts/errors/<YYYY-MM-DD>.json
//   (UTC day) = { n, kinds: { "<op>: <message>": n } }. Only the op and the error's own short message
//   (e.g. "sync: storage PUT 500 InternalError", "sync: lichess 502"), never what was sent. Kept 90 days.
// - the site: does SITE_URL (https://visuallychess.org/) answer with the app?
// - puzzles running low: devices say so in their once-a-day usage report (visit.low, sync/stats.js);
//   the day's totals hold lows: { <mode>: { <band>: devices } }.
const env = (k, d = '') => process.env[k] || d;
export const KEEP_ERROR_DAYS = 90;
const dayOf = (t) => new Date(t).toISOString().slice(0, 10);
export const errorKey = (t) => `alerts/errors/${dayOf(t)}.json`;

const locks = new Map();
async function oneAtATime(key, fn) {
  const before = locks.get(key) || Promise.resolve();
  const run = before.catch(() => {}).then(fn);
  locks.set(key, run);
  try { return await run; } finally { if (locks.get(key) === run) locks.delete(key); }
}
const readJson = async (storage, key) => { try { return JSON.parse((await storage.get(key)) || 'null'); } catch { return null; } };

/** Count one failed request (best effort: if storage itself is down, this fails quietly). */
export async function noteError(storage, op, message, now = Date.now()) {
  const kind = `${String(op).slice(0, 20)}: ${String(message || 'error').replace(/\s+/g, ' ').trim().slice(0, 120)}`;
  const key = errorKey(now);
  try {
    await oneAtATime(key, async () => {
      const e = (await readJson(storage, key)) || { n: 0, kinds: {} };
      e.n = (e.n || 0) + 1;
      e.kinds ||= {};
      if (kind in e.kinds || Object.keys(e.kinds).length < 50) e.kinds[kind] = (e.kinds[kind] || 0) + 1;
      await storage.put(key, JSON.stringify(e));
    });
  } catch { /* nothing more to do */ }
}

/** The error files from day `from` (YYYY-MM-DD) on: [{ day, n, kinds }], oldest first. */
export async function errorsSince(storage, from = '') {
  const out = [];
  const keys = await storage.list('alerts/errors/', { startAfter: from ? `alerts/errors/${from}` : '' });
  for (const k of keys) {
    const m = /^alerts\/errors\/(\d{4}-\d\d-\d\d)\.json$/.exec(k);
    if (!m || (from && m[1] < from)) continue;
    const e = await readJson(storage, k);
    if (e && Number(e.n) > 0) out.push({ day: m[1], n: Number(e.n), kinds: e.kinds && typeof e.kinds === 'object' ? e.kinds : {} });
  }
  return out;
}

/** Delete error files older than KEEP_ERROR_DAYS. */
export async function cleanupErrors(storage, now = Date.now()) {
  const before = errorKey(now - KEEP_ERROR_DAYS * 864e5);
  const old = (await storage.list('alerts/errors/', { max: 1000 })).filter((k) => k < before);
  for (const k of old) await storage.del(k);
  return old.length;
}

/** Does the site answer with the app? null when it does, else what went wrong. */
export async function checkSite(url = env('SITE_URL', 'https://visuallychess.org/')) {
  if (url === 'off') return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'visuallychess-check' } });
    const text = await res.text();
    if (!res.ok) return `${url} answered ${res.status}`;
    if (!/visuallychess/.test(text)) return `${url} answered, but not with the app`;
    return null;
  } catch (e) {
    return `${url} didn't answer (${e.name === 'TimeoutError' ? 'no answer within 15 seconds' : e.message})`;
  }
}

/**
 * Puzzles running low on the whole days d with from < d < to (YYYY-MM-DD, UTC; no from: only the day
 * before to): { <mode>: { <band>: devices } }, summed over those days.
 */
export async function lowsBetween(storage, from, to) {
  const toT = Date.parse(`${to}T00:00:00Z`);
  if (!from) from = dayOf(toT - 2 * 864e5);
  const out = {};
  const first = new Date(`${from}T00:00:00Z`);
  for (let t = Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 1); t < toT; t = Date.UTC(new Date(t).getUTCFullYear(), new Date(t).getUTCMonth() + 1, 1)) {
    const m = await readJson(storage, `stats/${dayOf(t).slice(0, 7)}.json`);
    for (const [day, d] of Object.entries(m?.days || {})) {
      if (day <= from || day >= to || !d?.lows || typeof d.lows !== 'object') continue;
      for (const [mode, bands] of Object.entries(d.lows)) {
        for (const [band, n] of Object.entries(bands || {})) {
          const o = (out[mode] ||= {});
          o[band] = (o[band] || 0) + (Number(n) || 0);
        }
      }
    }
  }
  return out;
}
