// The sync function as it ran before protocol 2 (commit 621662f), kept only for test-sync-upgrade.mjs:
// apps must keep syncing with it until the new function is uploaded, then switch by themselves.
// visuallychess sync: a Scaleway Serverless Function (Node). It keeps one copy of each person's
// progress, keyed by their Lichess account, and merges what each device sends into it with the
// app's own merge (src/progress-model.js), the same one backup files use. Build the upload with
// `node sync/build.mjs` (→ sync/dist/visuallychess-sync.zip, handler "handler.handle").
//
// Requests: POST, body JSON (sent as text/plain, so browsers need no preflight request):
//   { token, op: 'sync', epoch, base, full, data, lines }   → { epoch, rev, data | null, lines }
//   { token, op: 'delete' }                                 → { deleted: true }
// token = the Lichess login key; Lichess tells us whose it is (/api/account, no permissions needed).
// epoch: id of this stored copy (new after "delete"); rev: id of its latest version. A device sends
// only what's new since its last sync (full: false) as long as it knows the current epoch; it gets
// the merged copy back only when another device synced in between (base !== rev), else null.
// GET answers { ok: true, missing, storage } (to check the function is up and set up right).
//
// Settings (Scaleway function → Environment variables / Secrets):
//   S3_BUCKET, S3_REGION (fr-par), ALLOWED_ORIGINS (comma-separated app addresses),
//   secrets S3_ACCESS_KEY, S3_SECRET_KEY. Tests also use S3_ENDPOINT and LICHESS_URL.
// Nothing here logs tokens or progress.
import { createHash } from 'node:crypto';
import { mergeProgress, normaliseProgress, unionSavedLines, newId, withoutRatings } from '../src/progress-model.js';
import { bucket } from './s3.js';

const MAX_BODY = 5e6;                       // bytes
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
async function load(id) {
  const text = await storage().get(keyOf(id));
  if (!text) return null;
  try { const s = JSON.parse(text); return s && s.epoch && s.rev ? s : null; } catch { return null; }
}

async function sync(id, req) {
  const stored = await load(id);
  const sameEpoch = !!stored && req.epoch === stored.epoch;
  if (!req.full && !sameEpoch) return [409, { need: 'full' }];
  const data = withoutRatings(mergeProgress(stored?.data || {}, normaliseProgress(req.data)));
  const lines = unionSavedLines(stored?.lines, req.lines);
  const epoch = stored?.epoch || newId();
  const rev = newId();
  await storage().put(keyOf(id), JSON.stringify({ v: 1, epoch, rev, at: Date.now(), lines, data }));
  // the device already has everything when nothing else arrived since its last sync, or when
  // this was the first copy ever stored
  const upToDate = !stored || (sameEpoch && req.base === stored.rev);
  return [200, { epoch, rev, data: upToDate ? null : data, lines }];
}

// GET: is it set up? Names of missing settings and whether storage answers (no values, no user data).
const REQUIRED = ['S3_BUCKET', 'S3_REGION', 'S3_ACCESS_KEY', 'S3_SECRET_KEY', 'ALLOWED_ORIGINS'];
async function health() {
  const missing = REQUIRED.filter((k) => !process.env[k]);
  let check = 'not checked';
  if (!missing.includes('S3_BUCKET') && !missing.includes('S3_ACCESS_KEY') && !missing.includes('S3_SECRET_KEY')) {
    try { await storage().get('health-check'); check = 'ok'; } catch (e) { check = e.message; }
  }
  return { ok: true, service: 'visuallychess-sync', missing, bucket: env('S3_BUCKET'), region: env('S3_REGION', 'fr-par'), storage: check };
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
  if (body.length > MAX_BODY) return reply(413, { error: 'too big' }, out);
  let req;
  try { req = JSON.parse(body); } catch { return reply(400, { error: 'json' }, out); }
  if (!req || typeof req.token !== 'string' || !req.token) return reply(401, { error: 'login' }, out);
  try {
    const id = await lichessId(req.token);
    if (!id) return reply(401, { error: 'login' }, out);
    if (tooMany(id)) return reply(429, { error: 'slow down' }, out);
    const [status, obj] = await oneAtATime(id, async () => {
      if (req.op === 'delete') { await storage().del(keyOf(id)); return [200, { deleted: true }]; }
      if (req.op === 'sync') return sync(id, req);
      return [400, { error: 'op' }];
    });
    return reply(status, obj, out);
  } catch (e) {
    console.error('sync failed:', e.message);   // no user data in the log
    return reply(e.status || 500, { error: 'server', detail: e.message }, out);
  }
}
