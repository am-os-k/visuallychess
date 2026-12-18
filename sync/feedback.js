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
// { op: 'digest', key, test? } → { sent, feedback, problems, removed }
//   The daily check, called once a day by a CRON trigger (Scaleway: Functions → the function →
//   Triggers) whose arguments are {"op":"digest","key":"<DIGEST_KEY>"}. It sends ONE email through
//   Scaleway Transactional Email, and only when something needs the owner: feedback that came in since
//   the last check, errors in the function (sync/alerts.js), the site not answering (SITE_URL), or
//   devices running out of puzzles near their rating in a mode (from the usage counts; the same mode
//   and band at most once a week). Nothing to report: no email. feedback/state.json remembers what was
//   reported; if sending fails, it all comes again the next day. Messages older than 12 months and
//   error counts older than 90 days are deleted in the same run. test: true sends a short test email
//   (and changes nothing), to check the mail settings.
//
// Settings for the digest (Environment variables / Secrets of the function):
//   DIGEST_KEY (secret, any long random text, the same as in the trigger's arguments),
//   TEM_SECRET_KEY (secret: an API key allowed to send Transactional Email), TEM_PROJECT_ID,
//   MAIL_FROM (an address on a domain verified in Transactional Email), MAIL_TO (where the digest
//   goes). Optional: TEM_REGION (fr-par), MAIL_TZ (Europe/Amsterdam, for the times in the email),
//   FEEDBACK_PER_DAY (50), SITE_URL (https://visuallychess.org/; 'off' skips the site check). Tests also
//   use TEM_URL.
// Nothing here logs messages or addresses.
import { createHash, timingSafeEqual } from 'node:crypto';
import { errorsSince, cleanupErrors, checkSite, lowsBetween } from './alerts.js';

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

/** One saved message as the email and the stats page show it; null if the file is broken. */
async function readItem(storage, k) {
  try {
    const x = JSON.parse((await storage.get(k)) || 'null');
    return x && typeof x.message === 'string' ? { at: str(x.at), message: x.message, email: str(x.email), build: str(x.build) } : null;
  } catch { return null; }
}

/** For the stats page: the messages of the last `days` days, newest first (at most `max`, 10 read at a time). */
export async function listFeedback(storage, now = Date.now(), { days = 90, max = 150 } = {}) {
  const keys = (await storage.list('feedback/2', { startAfter: `feedback/${dayOf(now - days * 864e5)}/` })).slice(-max).reverse();
  const out = [];
  for (let i = 0; i < keys.length; i += 10) out.push(...await Promise.all(keys.slice(i, i + 10).map((k) => readItem(storage, k))));
  return out.filter(Boolean);
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
function when(iso) {
  const opts = { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false };
  try { return new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: env('MAIL_TZ', 'Europe/Amsterdam') }).format(new Date(iso)); }
  catch { return new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: 'UTC' }).format(new Date(iso)) + ' UTC'; }
}
const REPLY_SUBJECT = 'Re: your visuallychess feedback';

const MODE_NAMES = { tactics: 'Visualisation tactics', opening: 'Opening visualisation', blind: 'Blind tactics', storm: 'Blind storm',
  streak: 'Blind streak', endgame: 'Endgames', maia: 'Games against Maia', memo: 'Memorisation', drills: 'Drills' };
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * The email: new feedback (each message with who sent it, if they said, and when) and problems
 * (errors: [{ day, n, kinds }], site: text or null, lows: [{ mode, band, devices }]).
 */
export function compose(items, { more = false, test = false, waiting = 0, errors = [], site = null, lows = [] } = {}) {
  if (test) {
    const line = `This is a test of the daily check: the mail settings work. ${plural(waiting, 'message')} waiting for the next check.`;
    return { subject: 'visuallychess: test email from the daily check', text: line + '\n', html: `<p>${esc(line)}</p>` };
  }
  const n = items.length;
  const problems = [];
  if (site) problems.push(`The site: ${site}.`);
  for (const e of errors) {
    const kinds = Object.entries(e.kinds || {}).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, c]) => `${k} (${c}×)`).join('; ');
    problems.push(`${e.day}: ${plural(e.n, 'request')} failed in the function${kinds ? ` — ${kinds}` : ''}.`);
  }
  for (const l of lows) {
    problems.push(`${MODE_NAMES[l.mode] || l.mode}, rating ${l.band}–${Number(l.band) + 99}: ${plural(l.devices, 'device report', 'device reports')} of fewer than 30 unplayed puzzles left near their rating, with every part downloaded. Time to add puzzles there.`);
  }
  const subject = `visuallychess: ${[n ? `${plural(n, 'new message')}` : '', problems.length ? plural(problems.length, 'problem') : ''].filter(Boolean).join(', ')}`;
  const foot = 'Sent by the daily check of the visuallychess sync function, only when there is something new. Feedback and problems are also on your stats page. Messages are deleted from storage after 12 months.';
  const meta = (x) => [when(x.at), x.email ? `from ${x.email}` : 'no email address given', x.build ? `app ${x.build}` : ''].filter(Boolean).join(' · ');
  const fbHead = n ? `${plural(n, 'new message')} since the last check.${more ? ' More are waiting: they come in the next check.' : ''}` : '';
  const text = [
    ...(problems.length ? ['PROBLEMS', ...problems.map((p) => `- ${p}`), ''] : []),
    ...(n ? ['FEEDBACK', fbHead, '', ...items.flatMap((x) => ['────────────', meta(x), '', x.message, ''])] : []),
    '────────────', foot, ''].join('\n');
  const mailto = (a) => `mailto:${encodeURIComponent(a).replace(/%40/g, '@')}?subject=${encodeURIComponent(REPLY_SUBJECT)}`;
  const h2 = (t) => `<h2 style="font-size:17px;margin:18px 0 6px">${esc(t)}</h2>`;
  const html = `<div style="font:15px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;color:#222;max-width:640px">
${problems.length ? `${h2('Problems')}<ul>${problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
${n ? `${h2('Feedback')}<p>${esc(fbHead)}</p>
${items.map((x) => `<div style="border-top:1px solid #ddd;padding:10px 0">
<div style="color:#666;font-size:13px">${esc(when(x.at))} · ${x.email ? `<a href="${esc(mailto(x.email))}">${esc(x.email)}</a>` : 'no email address given'}${x.build ? ` · app ${esc(x.build)}` : ''}</div>
<div style="white-space:pre-wrap;margin-top:6px">${esc(x.message)}</div>
</div>`).join('\n')}` : ''}
<p style="border-top:1px solid #ddd;padding-top:10px;color:#666;font-size:13px">${esc(foot)}</p>
</div>`;
  // with one message from someone who left an address, "Reply" answers them straight away
  const replyTo = n === 1 && items[0].email ? items[0].email : '';
  return { subject, text, html, replyTo };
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

const LOW_AGAIN_DAYS = 7;
/** A day's errors minus what an earlier check already reported of that day. */
function minus(e, seen) {
  const kinds = {};
  const was = seen.kinds && typeof seen.kinds === 'object' ? seen.kinds : {};
  for (const [k, c] of Object.entries(e.kinds)) if (c - (Number(was[k]) || 0) > 0) kinds[k] = c - (Number(was[k]) || 0);
  return { ...e, n: e.n - (Number(seen.n) || 0), kinds };
}   // the same mode and band is reported again after a week at the earliest

export async function digest(storage, req, now = Date.now()) {
  const key = env('DIGEST_KEY');
  if (!key || !sameKey(req.key, key)) return [403, { error: 'key' }];
  const removed = await cleanup(storage, now) + await cleanupErrors(storage, now).catch(() => 0);
  const missing = MAIL_SETTINGS.filter((k) => !process.env[k]);
  if (missing.length) return [400, { error: 'settings', missing, removed }];
  let state = {};
  try { state = JSON.parse((await storage.get(STATE)) || '{}') || {}; } catch { state = {}; }
  // messages at least a minute old (one being saved this very moment waits for the next check)
  const upTo = keyFor(now - 60e3, '');
  const keys = (await storage.list('feedback/2', { startAfter: str(state.last), max: LIMITS.perMail + 1 })).filter((k) => k < upTo);
  if (req.test) { await sendMail(compose([], { test: true, waiting: keys.length })); return [200, { sent: 0, test: true, waiting: keys.length, removed }]; }
  const batch = keys.slice(0, LIMITS.perMail);
  const items = [];
  for (const k of batch) { const x = await readItem(storage, k); if (x) items.push(x); }
  // errors since the last check: whole days after it, and what came on its day after it
  const seenErr = state.err && typeof state.err === 'object' ? state.err : { day: '', n: 0, kinds: {} };
  const errors = (await errorsSince(storage, str(seenErr.day))).map((e) => (e.day === seenErr.day ? minus(e, seenErr) : e)).filter((e) => e.n > 0);
  // puzzles running low: whole days since the last check; each mode and band again after a week at most
  const today = dayOf(now), lowSent = state.lowSent && typeof state.lowSent === 'object' ? state.lowSent : {};
  const lows = [];
  for (const [mode, bands] of Object.entries(await lowsBetween(storage, str(state.lowDay), today))) {
    for (const [band, devices] of Object.entries(bands)) {
      const k = `${mode}:${band}`;
      if (devices > 0 && !(lowSent[k] && Date.parse(lowSent[k]) > now - LOW_AGAIN_DAYS * 864e5 + 3600e3)) lows.push({ mode, band: Number(band), devices });
    }
  }
  const site = await checkSite();
  const problems = errors.length + lows.length + (site ? 1 : 0);
  if (items.length || problems) await sendMail(compose(items, { more: keys.length > batch.length, errors, site, lows }));
  // reported now: every error up to this moment (today's file may still grow: its count so far is kept)
  const todays = (await errorsSince(storage, today)).find((e) => e.day === today);
  const next = { ...state, at: new Date(now).toISOString(), sent: items.length, lowDay: dayOf(now - 864e5),
    err: { day: today, n: todays ? todays.n : 0, kinds: todays ? todays.kinds : {} } };
  if (batch.length) next.last = batch.at(-1);
  for (const l of lows) lowSent[`${l.mode}:${l.band}`] = new Date(now).toISOString();
  for (const [k, t] of Object.entries(lowSent)) if (Date.parse(t) < now - 30 * 864e5) delete lowSent[k];
  next.lowSent = lowSent;
  await storage.put(STATE, JSON.stringify(next));
  return [200, { sent: items.length, problems, mailed: !!(items.length || problems), removed }];
}
