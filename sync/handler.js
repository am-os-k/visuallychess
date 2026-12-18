// visuallychess sync: a Scaleway Serverless Function (Node). It keeps each person's synced progress,
// keyed by their Lichess account. Build the upload with `node sync/build.mjs`
// (→ sync/dist/visuallychess-sync.zip, handler "handler.handle").
//
// Since December 2026 (protocol 2) the function no longer reads the progress: it stores what each
// device sends as a sealed package (any JSON), numbered 1, 2, 3 …, and hands every device the
// packages it hasn't had yet. The app merges them with its own merge (src/progress-model.js, the same
// as backup files). So new kinds of results, parked features coming back and new ways of deleting
// things need an app update only, never a new upload of this function. Now and then a device sends
// one combined copy ("base") that replaces the packages it covers, so the stored copy stays small.
//   users/<id>.json = { v: 2, epoch, seq, at, base: { upTo, fv, pkg } | null, pkgs: [{ n, at, fv, pkg }] }
//
// Requests: POST, body JSON (sent as text/plain, so browsers need no preflight request):
//   { token, op: 'sync2', epoch, have, fv, full, pkg?, base? } → { epoch, seq, base | null, pkgs, compact }
//       have: the last package the device has merged (0 = none); pkg: what's new on the device
//       (everything with full); fv: the app's build number; base: { upTo, pkg }, a combined copy of
//       everything up to package upTo (≤ have). Safety: a base is only taken from an app build at
//       least as new as everything it replaces, so an older app never drops data it doesn't know.
//       A device that doesn't know the current epoch (new device, copy deleted) must send everything.
//       compact: true asks the device for a combined copy next time (too many or too big packages).
//   { token, op: 'sync', epoch, full, data, lines } → { epoch, rev, data, lines }
//       the protocol of app versions before protocol 2: stored as a package as well, and answered
//       with the whole copy merged here (with the merge bundled in this file at build time)
//   { token, op: 'delete' } → { deleted: true }
//   { op: 'feedback', … } and { op: 'digest', key, … }: feedback from the app's Feedback page and the
//       daily digest email (no Lichess login; see sync/feedback.js)
//   { op: 'count', … } and { op: 'stats', key }: anonymous usage counts and the private stats page
//       (no Lichess login; see sync/stats.js)
// token = the Lichess login key; Lichess tells us whose it is (/api/account, no permissions needed).
// Every request that fails with a server error is counted for the daily check (sync/alerts.js).
// GET answers { ok: true, protocol, missing, storage, feedback, digest, counts, stats, alerts } (to check the
// function is up and set up right; digest and stats: 'ready' or the names of their missing settings).
//
// Settings (Scaleway function → Environment variables / Secrets):
//   S3_BUCKET, S3_REGION (fr-par), ALLOWED_ORIGINS (comma-separated app addresses),
//   secrets S3_ACCESS_KEY, S3_SECRET_KEY. Optional: MAX_BODY (bytes, default 5 MB), COMPACT_PKGS
//   (default 30), COMPACT_BYTES (default 400 kB). Tests also use S3_ENDPOINT and LICHESS_URL.
//   The feedback digest and the stats page have settings of their own: see sync/feedback.js and
//   sync/stats.js.
// Nothing here logs tokens or progress.
import { createHash } from 'node:crypto';
import { mergeProgress, normaliseProgress, unionSavedLines, newId, withoutRatings } from '../src/progress-model.js';
import { bucket } from './s3.js';
import { saveFeedback, digest, ipOf, MAIL_SETTINGS } from './feedback.js';
import { count, stats, STATS_SETTINGS } from './stats.js';
import { noteError } from './alerts.js';

const PROTOCOL = 2;
const num = (k, d) => (Number(process.env[k]) > 0 ? Number(process.env[k]) : d);
const TOKEN_TTL = 10 * 60e3;                // remember whose a login key is for 10 minutes
const RATE = { n: 120, per: 10 * 60e3 };    // requests per person
const env = (k, d = '') => process.env[k] || d;

let store = null;
const storage = () => store ||= bucket({ name: env('S3_BUCKET'), region: env('S3_REGION', 'fr-par'),
  accessKey: env('S3_ACCESS_KEY'), secretKey: env('S3_SECRET_KEY'), endpoint: env('S3_ENDPOINT') });
const who = new Map();     // sha256(token) → { id, at }
const hits = new Map();    // id → request times
const locks = new Map();   // id → promise of the request in progress (one at a time per person)

function corsHeaders(origin) {
  const allowed = env('ALLOWED_ORIGINS').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
  const h = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Vary: 'Origin' };
  if (origin && allowed.includes(origin)) {
    Object.assign(h, { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' });
  }
  return h;
}
const reply = (statusCode, obj, headers) => ({ statusCode, headers, body: JSON.stringify(obj) });

async function lichessId(token) {
  const k = createHash('sha256').update(token).digest('hex');
  const c = who.get(k);
  if (c && Date.now() - c.at < TOKEN_TTL) return c.id;
  const res = await fetch(`${env('LICHESS_URL', 'https://lichess.org')}/api/account`, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 401) return null;
  if (!res.ok) throw Object.assign(new Error(`lichess ${res.status}`), { status: 502 });
  const a = await res.json();
  const id = String(a?.id || '').toLowerCase();
  if (!/^[a-z0-9_-]{1,40}$/.test(id)) return null;
  if (who.size > 5000) who.clear();
  who.set(k, { id, at: Date.now() });
  return id;
}
function tooMany(id) {
  const now = Date.now();
  const list = (hits.get(id) || []).filter((t) => now - t < RATE.per);
  list.push(now);
  hits.set(id, list);
  return list.length > RATE.n;
}
async function oneAtATime(id, fn) {
  const before = locks.get(id) || Promise.resolve();
  const run = before.catch(() => {}).then(fn);
  locks.set(id, run);
  try { return await run; } finally { if (locks.get(id) === run) locks.delete(id); }
}

const keyOf = (id) => `users/${id}.json`;
const fvOf = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
const blank = () => ({ v: 2, epoch: newId(), seq: 0, base: null, pkgs: [] });
async function load(id) {
  const text = await storage().get(keyOf(id));
  if (!text) return null;
  let s;
  try { s = JSON.parse(text); } catch { return null; }
  if (s && s.v === 2 && s.epoch && Array.isArray(s.pkgs)) return s;
  // format 1 (before protocol 2): one merged copy. It becomes the base, with the same epoch, so the
  // devices carry on without sending everything again.
  if (s && s.epoch && s.rev) return { v: 2, epoch: s.epoch, seq: 1, base: { upTo: 1, fv: 0, pkg: { data: s.data || {}, lines: s.lines || [] } }, pkgs: [] };
  return null;
}
const store2 = (id, s) => storage().put(keyOf(id), JSON.stringify({ ...s, at: Date.now() }));
const newestFv = (s, upTo = Infinity) => Math.max(fvOf(s.base?.fv), ...s.pkgs.filter((p) => p.n <= upTo).map((p) => fvOf(p.fv)));

async function sync2(id, req) {
  let s = await load(id);
  const known = !!s && req.epoch === s.epoch;
  if (!known && !req.full) return [409, { need: 'full' }];
  s ||= blank();
  const fv = fvOf(req.fv);
  const have = known ? Math.max(0, Math.min(s.seq, Math.floor(fvOf(req.have)))) : 0;
  let mine = 0;
  if (req.pkg != null) { mine = ++s.seq; s.pkgs.push({ n: mine, at: Date.now(), fv, pkg: req.pkg }); }
  // a combined copy replaces the packages it covers, if it comes from an app as new as all of them
  const b = req.base;
  if (known && b && b.pkg != null && Number.isInteger(b.upTo) && b.upTo <= have && b.upTo > (s.base?.upTo || 0) && fv >= newestFv(s, b.upTo)) {
    s.base = { upTo: b.upTo, fv, pkg: b.pkg };
    s.pkgs = s.pkgs.filter((p) => p.n > b.upTo);
  }
  await store2(id, s);
  const big = s.pkgs.length > num('COMPACT_PKGS', 30) || JSON.stringify(s.pkgs).length > num('COMPACT_BYTES', 4e5);
  return [200, { epoch: s.epoch, seq: s.seq, base: have < (s.base?.upTo || 0) ? s.base.pkg : null,
    pkgs: s.pkgs.filter((p) => p.n > have && p.n !== mine).map((p) => p.pkg), compact: big && fv >= newestFv(s) }];
}

// App versions from before protocol 2: their results are stored as a package like any other; they
// get the whole copy back, merged here (they know nothing newer than this merge anyway).
async function syncOld(id, req) {
  let s = await load(id);
  const known = !!s && req.epoch === s.epoch;
  if (!req.full && !known) return [409, { need: 'full' }];
  s ||= blank();
  if (req.data != null) { s.seq++; s.pkgs.push({ n: s.seq, at: Date.now(), fv: 0, pkg: { data: req.data, lines: Array.isArray(req.lines) ? req.lines : [] } }); }
  await store2(id, s);
  let data = {}, lines = [];
  for (const p of [s.base?.pkg, ...s.pkgs.map((x) => x.pkg)]) {
    if (!p || typeof p !== 'object') continue;
    if (p.data && typeof p.data === 'object') data = mergeProgress(data, normaliseProgress(p.data));
    lines = unionSavedLines(lines, p.lines);
  }
  return [200, { epoch: s.epoch, rev: String(s.seq), data: withoutRatings(normaliseProgress(data)), lines }];
}

// GET: is it set up? Names of missing settings and whether storage answers (no values, no user data).
const REQUIRED = ['S3_BUCKET', 'S3_REGION', 'S3_ACCESS_KEY', 'S3_SECRET_KEY', 'ALLOWED_ORIGINS'];
async function health() {
  const missing = REQUIRED.filter((k) => !process.env[k]);
  let check = 'not checked';
  if (!missing.includes('S3_BUCKET') && !missing.includes('S3_ACCESS_KEY') && !missing.includes('S3_SECRET_KEY')) {
    try { await storage().get('health-check'); check = 'ok'; } catch (e) { check = e.message; }
  }
  const mail = MAIL_SETTINGS.filter((k) => !process.env[k]), st = STATS_SETTINGS.filter((k) => !process.env[k]);
  return { ok: true, service: 'visuallychess-sync', protocol: PROTOCOL, missing, bucket: env('S3_BUCKET'), region: env('S3_REGION', 'fr-par'), storage: check,
    feedback: true, digest: mail.length ? mail : 'ready', counts: true, stats: st.length ? st : 'ready', alerts: true };
}

export async function handle(event) {
  const headers = Object.fromEntries(Object.entries(event.headers || {}).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v[0] : v]));
  const out = corsHeaders(headers.origin);
  const method = (event.httpMethod || 'GET').toUpperCase();
  if (method === 'OPTIONS') return { statusCode: 204, headers: out, body: '' };
  if (method === 'GET') return reply(200, await health(), out);
  if (method !== 'POST') return reply(405, { error: 'method' }, out);
  if (headers.origin && !out['Access-Control-Allow-Origin']) return reply(403, { error: 'origin' }, out);
  let body = event.body || '';
  if (event.isBase64Encoded) body = Buffer.from(body, 'base64').toString('utf8');
  if (typeof body !== 'string') body = JSON.stringify(body);
  if (body.length > num('MAX_BODY', 5e6)) return reply(413, { error: 'too big' }, out);
  let req;
  try { req = JSON.parse(body); } catch { return reply(400, { error: 'json' }, out); }
  if (req && (req.op === 'count' || req.op === 'stats')) {
    try {
      const [status, obj] = req.op === 'count' ? await count(storage(), req, ipOf(headers), headers['user-agent']) : await stats(storage(), req, ipOf(headers));
      return reply(status, obj, out);
    } catch (e) {
      console.error(`${req.op} failed:`, e.message);
      await noteError(storage(), req.op, e.message);
      return reply(e.status || 500, { error: 'server', detail: e.message }, out);
    }
  }
  if (req && (req.op === 'feedback' || req.op === 'digest')) {
    try {
      const [status, obj] = req.op === 'feedback' ? await saveFeedback(storage(), req, ipOf(headers)) : await digest(storage(), req);
      return reply(status, obj, out);
    } catch (e) {
      console.error(`${req.op} failed:`, e.message);   // no messages or addresses in the log
      await noteError(storage(), req.op, e.message);
      return reply(e.status || 500, { error: 'server', detail: e.message }, out);
    }
  }
  if (!req || typeof req.token !== 'string' || !req.token) return reply(401, { error: 'login' }, out);
  try {
    const id = await lichessId(req.token);
    if (!id) return reply(401, { error: 'login' }, out);
    if (tooMany(id)) return reply(429, { error: 'slow down' }, out);
    const [status, obj] = await oneAtATime(id, async () => {
      if (req.op === 'delete') { await storage().del(keyOf(id)); return [200, { deleted: true }]; }
      if (req.op === 'sync2') return sync2(id, req);
      if (req.op === 'sync') return syncOld(id, req);
      return [400, { error: 'op' }];
    });
    return reply(status, obj, out);
  } catch (e) {
    console.error('sync failed:', e.message);   // no user data in the log
    await noteError(storage(), 'sync', e.message);
    return reply(e.status || 500, { error: 'server', detail: e.message }, out);
  }
}
