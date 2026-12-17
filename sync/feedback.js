// Feedback (Home → Feedback in the app) and the daily digest email, in the sync function.
//
// { op: 'feedback', message, email?, build?, website, ms } → { ok: true }
//   No login needed. Each message becomes one file, feedback/<day>/<time>-<random>.json (UTC), with
//   only what the person typed (the email address is optional) and the app's build number.
//   Against spam: "website" is a field people never see (bots fill it in), "ms" is how long the form
//   was open (the app waits 3 seconds; quicker is a bot): both get a polite "ok" and nothing is
//   saved. At most 2,000 characters, 5 messages an hour per sender (by IP address, kept in memory
//   only, as a hash) and FEEDBACK_PER_DAY (50) messages a day in all, so a flood can't fill the bucket.
//
// { op: 'digest', key, test? } → { sent, removed }
//   Called once a day by a CRON trigger (Scaleway: Functions → the function → Triggers) whose
//   arguments are {"op":"digest","key":"<DIGEST_KEY>"}. Sends ONE email with every message that came
//   in since the last digest, through Scaleway Transactional Email, and nothing when there is none.
//   feedback/state.json remembers the last message sent; if sending fails, they all come again the
//   next day. Messages older than 12 months are deleted in the same run. test: true sends a short
//   test email (and changes nothing), to check the mail settings.
//
// Settings for the digest (Environment variables / Secrets of the function):
//   DIGEST_KEY (secret, any long random text, the same as in the trigger's arguments),
//   TEM_SECRET_KEY (secret: an API key allowed to send Transactional Email), TEM_PROJECT_ID,
//   MAIL_FROM (an address on a domain verified in Transactional Email), MAIL_TO (where the digest
//   goes). Optional: TEM_REGION (fr-par), MAIL_TZ (Europe/Amsterdam, for the times in the email),
//   FEEDBACK_PER_DAY (50). Tests also use TEM_URL.
// Nothing here logs messages or addresses.
import { createHash, timingSafeEqual } from 'node:crypto';

export const LIMITS = { message: 2000, email: 254, perSender: 5, perSenderMs: 60 * 60e3, perDay: 50, minMs: 3000, perMail: 200, keepDays: 366 };
export const MAIL_SETTINGS = ['DIGEST_KEY', 'TEM_SECRET_KEY', 'TEM_PROJECT_ID', 'MAIL_FROM', 'MAIL_TO'];
const STATE = 'feedback/state.json';
const env = (k, d = '') => process.env[k] || d;
const perDay = () => (Number(env('FEEDBACK_PER_DAY')) > 0 ? Number(env('FEEDBACK_PER_DAY')) : LIMITS.perDay);
const str = (v) => (typeof v === 'string' ? v : '');
// no spaces, quotes, angle brackets, commas or semicolons: it may go into a Reply-To header
export const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;

const pad = (n, w = 2) => String(n).padStart(w, '0');
const dayOf = (t) => new Date(t).toISOString().slice(0, 10);
/** feedback/2026-12-17/073102123-k3j9x2.json: in key order = in time order. */
export function keyFor(t, rand = Math.random().toString(36).slice(2, 8).padEnd(6, '0')) {
  const d = new Date(t);
  return `feedback/${dayOf(t)}/${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}${pad(d.getUTCMilliseconds(), 3)}-${rand}.json`;
}

const senders = new Map();   // sha256(IP) → times of their last messages (memory only)
function tooOften(ip, now) {
  if (!ip) return false;     // no address known: the daily limit still holds
  const k = createHash('sha256').update(ip).digest('hex');
  const list = (senders.get(k) || []).filter((t) => now - t < LIMITS.perSenderMs);
  if (list.length >= LIMITS.perSender) { senders.set(k, list); return true; }
  list.push(now);
  if (senders.size > 5000) senders.clear();
  senders.set(k, list);
  return false;
}
/** The sender's address, as the function's front door passes it on. */
export const ipOf = (headers) => str(headers['x-forwarded-for']).split(',')[0].trim() || str(headers['x-real-ip']).trim();

export async function saveFeedback(storage, req, ip = '', now = Date.now()) {
  if (str(req.website)) return [200, { ok: true }];
  if (!(Number(req.ms) >= LIMITS.minMs)) return [200, { ok: true }];
  const message = str(req.message).replace(/\r\n?/g, '\n').trim();
  const email = str(req.email).trim();
  if (!message) return [400, { error: 'empty' }];
  if (message.length > LIMITS.message) return [400, { error: 'long' }];
  if (email && (email.length > LIMITS.email || !EMAIL.test(email))) return [400, { error: 'email' }];
  if (tooOften(ip, now)) return [429, { error: 'slow down' }];
  const today = await storage.list(`feedback/${dayOf(now)}/`, { max: perDay() });
  if (today.length >= perDay()) return [503, { error: 'full' }];
  await storage.put(keyFor(now), JSON.stringify({ at: new Date(now).toISOString(), message, email: email || null,
    build: str(req.build).slice(0, 40) || null }));
  return [200, { ok: true }];
}

function sameKey(a, b) {
  const x = Buffer.from(str(a)), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Delete messages older than 12 months (the oldest come first in key order). */
async function cleanup(storage, now) {
  const before = `feedback/${dayOf(now - LIMITS.keepDays * 864e5)}/`;
  const old = (await storage.list('feedback/2', { max: 1000 })).filter((k) => k < before);
  for (const k of old) await storage.del(k);
  return old.length;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
function when(iso) {
  const opts = { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false };
  try { return new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: env('MAIL_TZ', 'Europe/Amsterdam') }).format(new Date(iso)); }
  catch { return new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: 'UTC' }).format(new Date(iso)) + ' UTC'; }
}
const REPLY_SUBJECT = 'Re: your visuallychess feedback';

/** The digest email: every message, newest last, each with who sent it (if they said) and when. */
export function compose(items, { more = false, test = false, waiting = 0 } = {}) {
  if (test) {
    const line = `This is a test of the daily feedback digest: the mail settings work. ${waiting} message${waiting === 1 ? '' : 's'} waiting for the next digest.`;
    return { subject: 'visuallychess feedback: test email', text: line + '\n', html: `<p>${esc(line)}</p>` };
  }
  const n = items.length;
  const head = `${n} new message${n === 1 ? '' : 's'} since the last digest.${more ? ' More are waiting: they come in the next digest.' : ''}`;
  const foot = 'Messages are deleted from storage after 12 months. Sent once a day by the visuallychess sync function, only when there is new feedback.';
  const meta = (x) => [when(x.at), x.email ? `from ${x.email}` : 'no email address given', x.build ? `app ${x.build}` : ''].filter(Boolean).join(' · ');
  const text = [head, '', ...items.flatMap((x) => ['────────────', meta(x), '', x.message, '']), '────────────', foot, ''].join('\n');
  const mailto = (a) => `mailto:${encodeURIComponent(a).replace(/%40/g, '@')}?subject=${encodeURIComponent(REPLY_SUBJECT)}`;
  const html = `<div style="font:15px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;color:#222;max-width:640px">
<p>${esc(head)}</p>
${items.map((x) => `<div style="border-top:1px solid #ddd;padding:10px 0">
<div style="color:#666;font-size:13px">${esc(when(x.at))} · ${x.email ? `<a href="${esc(mailto(x.email))}">${esc(x.email)}</a>` : 'no email address given'}${x.build ? ` · app ${esc(x.build)}` : ''}</div>
<div style="white-space:pre-wrap;margin-top:6px">${esc(x.message)}</div>
</div>`).join('\n')}
<p style="border-top:1px solid #ddd;padding-top:10px;color:#666;font-size:13px">${esc(foot)}</p>
</div>`;
  // with one message from someone who left an address, "Reply" answers them straight away
  const replyTo = n === 1 && items[0].email ? items[0].email : '';
  return { subject: `visuallychess feedback: ${n} new message${n === 1 ? '' : 's'}`, text, html, replyTo };
}

async function sendMail({ subject, text, html, replyTo }) {
  const body = { from: { email: env('MAIL_FROM'), name: 'visuallychess feedback' },
    to: env('MAIL_TO').split(',').map((s) => s.trim()).filter(Boolean).map((email) => ({ email })),
    subject, text, html, project_id: env('TEM_PROJECT_ID') };
  if (replyTo) body.additional_headers = [{ key: 'Reply-To', value: replyTo }];
  const res = await fetch(`${env('TEM_URL', 'https://api.scaleway.com')}/transactional-email/v1alpha1/regions/${env('TEM_REGION', 'fr-par')}/emails`,
    { method: 'POST', headers: { 'X-Auth-Token': env('TEM_SECRET_KEY'), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) {
    const why = String((await res.json().catch(() => null))?.message || '').slice(0, 200);
    throw Object.assign(new Error(`mail ${res.status}${why ? ` ${why}` : ''}`), { status: 502 });
  }
}

export async function digest(storage, req, now = Date.now()) {
  const key = env('DIGEST_KEY');
  if (!key || !sameKey(req.key, key)) return [403, { error: 'key' }];
  const removed = await cleanup(storage, now);
  const missing = MAIL_SETTINGS.filter((k) => !process.env[k]);
  if (missing.length) return [400, { error: 'settings', missing, removed }];
  let state = {};
  try { state = JSON.parse((await storage.get(STATE)) || '{}') || {}; } catch { state = {}; }
  // messages at least a minute old (one being saved this very moment waits for the next digest)
  const upTo = keyFor(now - 60e3, '');
  const keys = (await storage.list('feedback/2', { startAfter: str(state.last), max: LIMITS.perMail + 1 })).filter((k) => k < upTo);
  if (req.test) { await sendMail(compose([], { test: true, waiting: keys.length })); return [200, { sent: 0, test: true, waiting: keys.length, removed }]; }
  const batch = keys.slice(0, LIMITS.perMail);
  if (!batch.length) return [200, { sent: 0, removed }];
  const items = [];
  for (const k of batch) {
    try {
      const x = JSON.parse((await storage.get(k)) || 'null');
      if (x && typeof x.message === 'string') items.push({ at: str(x.at), message: x.message, email: str(x.email), build: str(x.build) });
    } catch { /* a broken file: skip it */ }
  }
  if (items.length) await sendMail(compose(items, { more: keys.length > batch.length }));
  await storage.put(STATE, JSON.stringify({ last: batch.at(-1), at: new Date(now).toISOString(), sent: items.length }));
  return [200, { sent: items.length, removed }];
}
