// The feedback part of the sync function (sync/feedback.js) in Node against fakes: listing keys in
// the bucket (signed queries, paging), saving feedback (no login, checks, spam traps, limits) and the
// daily check email through a fake Scaleway Transactional Email (key, settings, one email with
// everything new, nothing when there is nothing, failures retried, old messages deleted), with the
// problems it reports (sync/alerts.js): errors in the function, the site not answering (a fake site),
// devices running out of puzzles (at most once a week per mode and band); and the stats page's
// feedback and error lists.
//   node test-feedback-server.mjs
import http from 'node:http';
import { signS3, bucket } from './sync/s3.js';
import { fakeS3, fakeLichess, useFakes, KEYS } from './sync/fakes.mjs';

let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };

// AWS's published example for a signed GET with a query string (List Objects)
const ex = { region: 'us-east-1', accessKey: 'AKIAIOSFODNN7EXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', date: new Date('2013-05-24T00:00:00Z'), host: 'examplebucket.s3.amazonaws.com' };
check(signS3({ ...ex, method: 'GET', path: '/', query: { 'max-keys': 2, prefix: 'J' } }).authorization.endsWith('Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7'), 'S3 signature matches AWS\'s list example');

// a fake Transactional Email API: keeps what it's sent; fail = the status to answer with
const mails = [];
let fail = 0;
const tem = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    if (fail) { res.writeHead(fail, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ message: 'domain not verified' })); }
    mails.push({ url: req.url, key: req.headers['x-auth-token'], body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
    res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"emails":[{"id":"x"}]}');
  });
});
await new Promise((r) => tem.listen(9322, r));
// a fake site for the daily check's site check: site = 'ok' | 'down' | 'other'
let site = 'ok';
const web = http.createServer((req, res) => {
  if (site === 'down') { res.writeHead(500); return res.end('oops'); }
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(site === 'ok' ? '<!DOCTYPE html><title>visuallychess</title>' : '<!DOCTYPE html><title>Parked domain</title>');
});
await new Promise((r) => web.listen(9323, r));
process.env.SITE_URL = 'off';   // no site check until the part about problems

const s3 = await fakeS3(9320), li = await fakeLichess(9321, new Map());
useFakes({ s3, lichess: li });
const { handle } = await import('./sync/handler.js');
const ORIGIN = 'http://localhost:8765';
let ip = '10.0.0.1';
async function call(body, { origin = ORIGIN, method = 'POST' } = {}) {
  const headers = { 'X-Forwarded-For': `${ip}, 100.64.0.1` };
  if (origin) headers.Origin = origin;
  const r = await handle({ httpMethod: method, headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
  return { status: r.statusCode, headers: r.headers, json: r.body ? JSON.parse(r.body) : null };
}
const saved = () => [...s3.objects.keys()].filter((k) => /^feedback\/2/.test(k)).sort();
const fb = (extra = {}) => ({ op: 'feedback', message: 'The storm timer is too fast on my phone.', email: '', build: '2026-12-17 0712', website: '', ms: 5000, ...extra });

// ------------------------------------------------------------- listing ---
const store = bucket({ name: KEYS.bucket, region: KEYS.region, accessKey: KEYS.accessKey, secretKey: KEYS.secretKey, endpoint: s3.url });
for (const k of ['a/1', 'a/2', 'a/3', 'a/4', 'a/5', 'b/1']) await store.put(k, '{}');
check(JSON.stringify(await store.list('a/')) === '["a/1","a/2","a/3","a/4","a/5"]', 'list: every key under a prefix, over several pages, in order');
check(JSON.stringify(await store.list('a/', { startAfter: 'a/2' })) === '["a/3","a/4","a/5"]', 'list: after a given key');
check(JSON.stringify(await store.list('a/', { max: 3 })) === '["a/1","a/2","a/3"]', 'list: at most max keys');
check(s3.log.every((x) => x.ok), 'every request, lists too, was signed correctly');
for (const k of ['a/1', 'a/2', 'a/3', 'a/4', 'a/5', 'b/1']) s3.objects.delete(k);

// ------------------------------------------------------------ feedback ---
let r = await call(null, { method: 'GET' });
check(r.json.feedback === true && Array.isArray(r.json.digest) && r.json.digest.includes('DIGEST_KEY'), 'GET says feedback is there and which digest settings are missing', JSON.stringify(r.json.digest));
r = await call(fb({ email: 'anna@example.org' }));
check(r.status === 200 && r.json.ok && r.headers['Access-Control-Allow-Origin'] === ORIGIN, 'feedback without a Lichess login is saved', JSON.stringify(r.json));
const one = JSON.parse(s3.objects.get(saved()[0]) || 'null');
check(saved().length === 1 && /^feedback\/\d{4}-\d\d-\d\d\/\d{9}-[a-z0-9]{6}\.json$/.test(saved()[0]), 'one file per message, by day and time', saved()[0]);
check(one && one.message === fb().message && one.email === 'anna@example.org' && one.build === '2026-12-17 0712' && Object.keys(one).sort().join() === 'at,build,email,message',
  'it holds only the message, the address, the app build and the time', JSON.stringify(one));
r = await call(fb({ message: '  Line one\r\nline two  ', email: '' }));
check(r.status === 200 && JSON.parse(s3.objects.get(saved()[1])).message === 'Line one\nline two' && JSON.parse(s3.objects.get(saved()[1])).email === null, 'without an address too; spaces trimmed, line ends kept');
r = await call(fb({ message: '   ' }));
check(r.status === 400 && r.json.error === 'empty', 'an empty message is refused');
r = await call(fb({ message: 'x'.repeat(2001) }));
check(r.status === 400 && r.json.error === 'long', 'more than 2,000 characters is refused');
check((await call(fb({ message: 'x'.repeat(2000) }))).status === 200, 'exactly 2,000 characters is fine');
for (const bad of ['anna', 'anna@example', 'a b@example.org', 'anna@example.org, eve@example.org', 'anna@example.org\nBcc: eve@example.org', `${'a'.repeat(250)}@example.org`]) {
  r = await call(fb({ email: bad }));
  check(r.status === 400 && r.json.error === 'email', `a bad address is refused: ${JSON.stringify(bad).slice(0, 40)}`);
}
const n0 = saved().length;
r = await call(fb({ website: 'http://spam.example' }));
check(r.status === 200 && r.json.ok && saved().length === n0, 'the hidden field filled in (a bot): "ok", but nothing is saved');
r = await call(fb({ ms: 800 }));
check(r.status === 200 && saved().length === n0, 'sent within 3 seconds (a bot): "ok", but nothing is saved');
r = await call(fb({ ms: undefined }));
check(r.status === 200 && saved().length === n0, 'no time given: nothing is saved');
r = await call(fb(), { origin: 'https://evil.example' });
check(r.status === 403 && saved().length === n0, 'other websites are refused');
// 5 an hour per sender: this address has sent 3 that counted (+ 1 refused as too long, which doesn't count)
check((await call(fb())).status === 200 && (await call(fb())).status === 200, 'a 4th and 5th message in an hour are fine');
r = await call(fb());
check(r.status === 429 && saved().length === n0 + 2, 'a 6th within the hour from the same sender is refused');
ip = '10.0.0.2';
check((await call(fb())).status === 200, 'another sender can still send');
// the daily limit, for everyone together
process.env.FEEDBACK_PER_DAY = String(saved().length + 1);
ip = '10.0.0.3';
check((await call(fb())).status === 200, 'up to the daily limit, messages are saved');
r = await call(fb());
check(r.status === 503 && r.json.error === 'full', 'past the daily limit, nothing more is saved that day', JSON.stringify(r.json));
delete process.env.FEEDBACK_PER_DAY;
ip = '';
const n1 = saved().length;
for (let i = 0; i < 6; i++) await call(fb());
check(saved().length === n1 + 6, 'without a sender address only the daily limit counts');
check(s3.log.every((x) => x.ok), 'all storage requests were signed correctly');

// -------------------------------------------------------------- digest ---
const { digest } = await import('./sync/feedback.js');
r = await call({ op: 'digest', key: 'anything' }, { origin: null });
check(r.status === 403, 'digest: refused while DIGEST_KEY is not set');
process.env.DIGEST_KEY = 'k-0123456789abcdef';
r = await call({ op: 'digest', key: 'k-wrong-key-6789abcdef' }, { origin: null });
check(r.status === 403 && mails.length === 0, 'digest: a wrong key is refused');
r = await call({ op: 'digest' }, { origin: null });
check(r.status === 403, 'digest: no key is refused');
r = await call({ op: 'digest', key: 'k-0123456789abcdef' }, { origin: null });
check(r.status === 400 && r.json.error === 'settings' && r.json.missing.join() === 'TEM_SECRET_KEY,TEM_PROJECT_ID,MAIL_FROM,MAIL_TO', 'digest: says which mail settings are missing', JSON.stringify(r.json));
Object.assign(process.env, { TEM_SECRET_KEY: 'tem-secret', TEM_PROJECT_ID: 'proj-1', MAIL_FROM: 'feedback@visuallychess.org', MAIL_TO: 'owner@example.net', TEM_URL: 'http://localhost:9322' });
r = await call(null, { method: 'GET' });
check(r.json.digest === 'ready', 'GET: digest ready once every setting is there');
r = await call({ op: 'digest', key: 'k-0123456789abcdef', test: true }, { origin: null });
check(r.status === 200 && mails.length === 1 && /test/.test(mails[0].body.subject) && !s3.objects.has('feedback/state.json'), 'test: true sends a test email and changes nothing', JSON.stringify(r.json));
check(mails[0].url === '/transactional-email/v1alpha1/regions/fr-par/emails' && mails[0].key === 'tem-secret' && mails[0].body.project_id === 'proj-1'
  && mails[0].body.from.email === 'feedback@visuallychess.org' && mails[0].body.to[0].email === 'owner@example.net' && mails[0].body.subject.length >= 10, 'the email goes to Transactional Email with the right key, project, sender and recipient');
mails.length = 0;
r = await call({ op: 'digest', key: 'k-0123456789abcdef' }, { origin: null });
check(r.status === 200 && r.json.sent === 0 && r.json.mailed === false && mails.length === 0, 'messages younger than a minute wait for the next digest', JSON.stringify(r.json));
const later = Date.now() + 2 * 60e3, all = saved().length;
fail = 500;
r = await digest(store, { key: 'k-0123456789abcdef' }, later).catch((e) => e);
check(r instanceof Error && r.status === 502 && /mail 500 domain not verified/.test(r.message) && !JSON.parse(s3.objects.get('feedback/state.json') || '{}').last, 'if sending fails, nothing is marked as sent', String(r.message));
fail = 0;
r = await digest(store, { key: 'k-0123456789abcdef' }, later);
const m = mails[0]?.body;
check(r[0] === 200 && r[1].sent === all && mails.length === 1, `ONE email with all ${all} messages`, JSON.stringify(r[1]));
check(m && m.subject === `visuallychess: ${all} new messages` && !m.text.includes('PROBLEMS') && m.text.includes('The storm timer is too fast on my phone.') && m.text.includes('from anna@example.org') && m.text.includes('no email address given') && m.text.includes('app 2026-12-17 0712'),
  'it names each sender (or that there is none), the app build and the message');
check(m && m.html.includes('href="mailto:anna@example.org?subject=Re%3A%20your%20visuallychess%20feedback"') && !m.additional_headers, 'reply links for each address; no Reply-To with several messages');
check(JSON.parse(s3.objects.get('feedback/state.json')).last === saved().at(-1), 'the last message sent is remembered');
mails.length = 0;
r = await digest(store, { key: 'k-0123456789abcdef' }, later + 864e5);
check(r[1].sent === 0 && mails.length === 0, 'no new feedback: no email');
ip = '10.0.0.9';
await call(fb({ message: '<b>Bold</b> & "quoted"', email: 'bo@example.com' }));
r = await digest(store, { key: 'k-0123456789abcdef' }, Date.now() + 2 * 60e3);
check(r[1].sent === 1 && mails[0].body.subject === 'visuallychess: 1 new message', 'the next digest has only what is new', mails[0]?.body.subject);
check(mails[0].body.additional_headers?.[0]?.key === 'Reply-To' && mails[0].body.additional_headers[0].value === 'bo@example.com', 'one message with an address: Reply answers them');
check(mails[0].body.html.includes('&#60;b&#62;Bold&#60;/b&#62; &#38; &#34;quoted&#34;') && !mails[0].body.html.includes('<b>Bold'), 'the message is escaped in the HTML email');

// ------------------------------------------------------------ problems ---
const { noteError, errorsSince, checkSite, lowsBetween } = await import('./sync/alerts.js');
const KEY = { key: 'k-0123456789abcdef' }, DAY = 864e5, now0 = Date.now();
const dayOf = (t) => new Date(t).toISOString().slice(0, 10);
const errFile = (t) => JSON.parse(s3.objects.get(`alerts/errors/${dayOf(t)}.json`) || 'null');
process.env.SITE_URL = 'http://localhost:9323/';
check(await checkSite() === null, 'site check: the app answers, all is well');
site = 'down';
check(/answered 500/.test(await checkSite() || ''), 'site check: an error page is a problem', await checkSite());
site = 'other';
check(/not with the app/.test(await checkSite() || ''), 'site check: a page without the app (e.g. a parked domain) is a problem');
check(/didn't answer/.test(await checkSite('http://localhost:9') || ''), "site check: no answer at all is a problem");
check(await checkSite('off') === null, "site check: SITE_URL 'off' skips it");
// the site is down and sending the email fails: the function counts its own error
site = 'down'; fail = 500; mails.length = 0;
r = await call({ op: 'digest', ...KEY }, { origin: null });
let e = errFile(now0);
check(r.status === 502 && e && e.n === 1 && e.kinds['digest: mail 500 domain not verified'] === 1, 'a request that fails is counted per day, with only its op and short error', JSON.stringify(e));
fail = 0;
r = await call({ op: 'digest', ...KEY }, { origin: null });
let mm = mails[0]?.body;
check(r.status === 200 && r.json.sent === 0 && r.json.problems === 2 && mails.length === 1 && mm.subject === 'visuallychess: 2 problems', 'site down + an error: one email with 2 problems', JSON.stringify(r.json) + ' ' + mm?.subject);
check(mm && mm.text.startsWith('PROBLEMS') && mm.text.includes('answered 500') && mm.text.includes(`${dayOf(now0)}: 1 request failed in the function — digest: mail 500 domain not verified (1×)`)
  && !mm.text.includes('FEEDBACK') && mm.html.includes('<h2') && !mm.additional_headers, 'it says what went wrong and when; no feedback part when there is none', mm?.text.split('\n')[1]);
site = 'ok'; mails.length = 0;
r = await call({ op: 'digest', ...KEY }, { origin: null });
check(r.json.problems === 0 && r.json.mailed === false && mails.length === 0, 'the site works again and the error was reported: no email', JSON.stringify(r.json));
await noteError(store, 'sync', 'storage PUT 500 InternalError', now0);
await noteError(store, 'sync', 'storage PUT 500 InternalError', now0);
await noteError(store, 'count', 'lichess\n502   ', now0);
e = errFile(now0);
check(e.n === 4 && e.kinds['sync: storage PUT 500 InternalError'] === 2 && e.kinds['count: lichess 502'] === 1, 'errors of the same kind are added up', JSON.stringify(e));
check(JSON.stringify(Object.keys(JSON.parse(s3.objects.get('alerts/errors/' + dayOf(now0) + '.json')))) === '["n","kinds"]', 'the error file holds only counts');
r = await digest(store, KEY, now0 + 60e3);
mm = mails[0]?.body;
check(r[1].problems === 1 && mm && mm.subject === 'visuallychess: 1 problem' && mm.text.includes('3 requests failed') && mm.text.includes('sync: storage PUT 500 InternalError (2×); count: lichess 502 (1×)'),
  'more errors the same day: only the new ones are reported', mm?.text.split('\n')[1]);
mails.length = 0;
r = await digest(store, KEY, now0 + 2 * 60e3);
check(r[1].mailed === false && mails.length === 0, '…and not again');
check((await errorsSince(store, dayOf(now0))).length === 1 && (await errorsSince(store, dayOf(now0 + DAY))).length === 0, 'errorsSince: from a given day on');
// feedback and a problem in the same email
ip = '10.0.0.10';
await call(fb({ message: 'Love the blind storm!', email: 'cy@example.org' }));
await noteError(store, 'feedback', 'storage PUT 503 SlowDown', now0);
r = await digest(store, KEY, Date.now() + 2 * 60e3);
mm = mails[0]?.body;
check(r[1].sent === 1 && r[1].problems === 1 && mm?.subject === 'visuallychess: 1 new message, 1 problem' && mm.text.indexOf('PROBLEMS') < mm.text.indexOf('FEEDBACK') && mm.text.includes('Love the blind storm!')
  && mm.additional_headers?.[0]?.value === 'cy@example.org', 'feedback and a problem: one email, problems first; Reply still answers the one sender', mm?.subject);
mails.length = 0;

// puzzles running low (devices report it in the usage counts: stats/<month>.json days[d].lows)
function addLow(t, mode, band, n) {
  const f = `stats/${dayOf(t).slice(0, 7)}.json`, m = JSON.parse(s3.objects.get(f) || '{"v":1,"days":{}}');
  const d = (m.days[dayOf(t)] ||= { visits: 0 });
  ((d.lows ||= {})[mode] ||= {})[band] = ((d.lows[mode] || {})[band] || 0) + n;
  s3.objects.set(f, JSON.stringify(m));
}
addLow(now0, 'storm', 1500, 3);
check(JSON.stringify(await lowsBetween(store, dayOf(now0 - DAY), dayOf(now0 + DAY))) === '{"storm":{"1500":3}}' && JSON.stringify(await lowsBetween(store, dayOf(now0 - DAY), dayOf(now0))) === '{}',
  'lowsBetween: only whole days between the two');
r = await digest(store, KEY, now0 + DAY);
mm = mails[0]?.body;
check(r[1].problems === 1 && mm?.subject === 'visuallychess: 1 problem' && mm.text.includes('Blind storm, rating 1500–1599: 3 device reports of fewer than 30 unplayed puzzles'),
  "a day with devices running low in a mode: reported the next morning", mm?.text.split('\n')[1]);
mails.length = 0;
addLow(now0 + DAY, 'storm', 1500, 2);
addLow(now0 + DAY, 'storm', 1600, 1);
addLow(now0 + DAY, 'blind', 900, 1);
r = await digest(store, KEY, now0 + 2 * DAY);
mm = mails[0]?.body;
check(r[1].problems === 2 && mm && !mm.text.includes('rating 1500–1599') && mm.text.includes('Blind storm, rating 1600–1699: 1 device report ') && mm.text.includes('Blind tactics, rating 900–999'),
  'the same mode and band again within a week: left out; new ones reported', mm?.text.split('\n').slice(1, 4).join(' | '));
mails.length = 0;
r = await digest(store, KEY, now0 + 3 * DAY);
check(r[1].mailed === false && mails.length === 0, 'nothing new the next day: no email');
addLow(now0 + 8 * DAY, 'storm', 1500, 1);
r = await digest(store, KEY, now0 + 9 * DAY);
mm = mails[0]?.body;
check(r[1].problems === 1 && mm?.text.includes('Blind storm, rating 1500–1599: 1 device report '), 'after a week the same mode and band is reported again', JSON.stringify(r[1]));
mails.length = 0;

// the stats page gets the feedback (newest first) and the errors of the last 30 days
process.env.STATS_KEY = 'a-long-random-stats-key-0123456789';
r = await call({ op: 'stats', key: process.env.STATS_KEY });
const list = r.json.feedback || [];
check(r.status === 200 && list.length === saved().length && list[0].message === 'Love the blind storm!' && list[0].email === 'cy@example.org' && list[0].build === '2026-12-17 0712' && list[1].message.startsWith('<b>Bold')
  && list.some((x) => x.email === '') && Object.keys(list[0]).sort().join() === 'at,build,email,message', 'stats page: the feedback, newest first', `${list.length} ${JSON.stringify(list[0])}`);
check(r.json.errors?.length === 1 && r.json.errors[0].day === dayOf(now0) && r.json.errors[0].n === 5 && r.json.errors[0].kinds['digest: mail 500 domain not verified'] === 1,
  'stats page: the errors per day', JSON.stringify(r.json.errors));
r = await call(null, { method: 'GET' });
check(r.json.alerts === true, 'GET says the daily check knows about problems');

// messages older than 12 months are deleted, newer ones kept; error counts after 90 days
s3.objects.set('feedback/2024-01-05/101010101-aaaaaa.json', '{"message":"old"}');
s3.objects.set('feedback/2026-01-10/101010101-bbbbbb.json', '{"message":"keep"}');
s3.objects.set('alerts/errors/2024-01-05.json', '{"n":1,"kinds":{}}');
const before = saved().length;
r = await digest(store, KEY, Date.parse('2026-12-17T07:00:00Z') + 5 * 864e5);
check(r[1].removed === 2 && !s3.objects.has('feedback/2024-01-05/101010101-aaaaaa.json') && s3.objects.has('feedback/2026-01-10/101010101-bbbbbb.json') && saved().length === before - 1
  && !s3.objects.has('alerts/errors/2024-01-05.json') && s3.objects.has(`alerts/errors/${dayOf(now0)}.json`),
  'messages older than 12 months and error counts older than 90 days are deleted, younger ones kept', JSON.stringify(r[1]));
check(s3.log.every((x) => x.ok), 'all storage requests were signed correctly');

for (const s of [s3.server, li.server, tem, web]) s.close();
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
