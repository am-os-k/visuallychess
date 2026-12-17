// The feedback part of the sync function (sync/feedback.js) in Node against fakes: listing keys in
// the bucket (signed queries, paging), saving feedback (no login, checks, spam traps, limits) and the
// daily digest email through a fake Scaleway Transactional Email (key, settings, one email with
// everything new, nothing when there is nothing, failures retried, old messages deleted).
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
check(r.status === 200 && r.json.sent === 0 && mails.length === 0, 'messages younger than a minute wait for the next digest');
const later = Date.now() + 2 * 60e3, all = saved().length;
fail = 500;
r = await digest(store, { key: 'k-0123456789abcdef' }, later).catch((e) => e);
check(r instanceof Error && r.status === 502 && /mail 500 domain not verified/.test(r.message) && !s3.objects.has('feedback/state.json'), 'if sending fails, nothing is marked as sent', String(r.message));
fail = 0;
r = await digest(store, { key: 'k-0123456789abcdef' }, later);
const m = mails[0]?.body;
check(r[0] === 200 && r[1].sent === all && mails.length === 1, `ONE email with all ${all} messages`, JSON.stringify(r[1]));
check(m && m.subject === `visuallychess feedback: ${all} new messages` && m.text.includes('The storm timer is too fast on my phone.') && m.text.includes('from anna@example.org') && m.text.includes('no email address given') && m.text.includes('app 2026-12-17 0712'),
  'it names each sender (or that there is none), the app build and the message');
check(m && m.html.includes('href="mailto:anna@example.org?subject=Re%3A%20your%20visuallychess%20feedback"') && !m.additional_headers, 'reply links for each address; no Reply-To with several messages');
check(JSON.parse(s3.objects.get('feedback/state.json')).last === saved().at(-1), 'the last message sent is remembered');
mails.length = 0;
r = await digest(store, { key: 'k-0123456789abcdef' }, later + 864e5);
check(r[1].sent === 0 && mails.length === 0, 'no new feedback: no email');
ip = '10.0.0.9';
await call(fb({ message: '<b>Bold</b> & "quoted"', email: 'bo@example.com' }));
r = await digest(store, { key: 'k-0123456789abcdef' }, Date.now() + 2 * 60e3);
check(r[1].sent === 1 && mails[0].body.subject === 'visuallychess feedback: 1 new message', 'the next digest has only what is new');
check(mails[0].body.additional_headers?.[0]?.key === 'Reply-To' && mails[0].body.additional_headers[0].value === 'bo@example.com', 'one message with an address: Reply answers them');
check(mails[0].body.html.includes('&#60;b&#62;Bold&#60;/b&#62; &#38; &#34;quoted&#34;') && !mails[0].body.html.includes('<b>Bold'), 'the message is escaped in the HTML email');
// messages older than 12 months are deleted, newer ones kept
s3.objects.set('feedback/2024-01-05/101010101-aaaaaa.json', '{"message":"old"}');
s3.objects.set('feedback/2026-01-10/101010101-bbbbbb.json', '{"message":"keep"}');
const before = saved().length;
r = await digest(store, { key: 'k-0123456789abcdef' }, Date.parse('2026-12-17T07:00:00Z') + 5 * 864e5);
check(r[1].removed === 1 && !s3.objects.has('feedback/2024-01-05/101010101-aaaaaa.json') && s3.objects.has('feedback/2026-01-10/101010101-bbbbbb.json') && saved().length === before - 1,
  'messages older than 12 months are deleted, younger ones kept', JSON.stringify(r[1]));
check(s3.log.every((x) => x.ok), 'all storage requests were signed correctly');

for (const s of [s3.server, li.server, tem]) s.close();
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
