// The sync function (sync/handler.js) in Node against fakes (sync/fakes.mjs): S3 signatures (also
// against AWS's published examples), whose progress it is (Lichess), first and later syncs, two
// devices, sending only what's new, "need full", delete, bad logins, origins, limits.
//   node test-sync-server.mjs
import { signS3 } from './sync/s3.js';
import { fakeS3, fakeLichess, useFakes } from './sync/fakes.mjs';
import { normaliseProgress, progressSince, mergeProgress } from './src/progress-model.js';

let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };

// ------------------------------------------------------------- signatures ---
const ex = { region: 'us-east-1', accessKey: 'AKIAIOSFODNN7EXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', date: new Date('2013-05-24T00:00:00Z'), host: 'examplebucket.s3.amazonaws.com' };
check(signS3({ ...ex, method: 'GET', path: '/test.txt', headers: { range: 'bytes=0-9' } }).authorization.endsWith('Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41'), 'S3 signature matches AWS\'s GET example');
check(signS3({ ...ex, method: 'PUT', path: '/test$file.text', headers: { date: 'Fri, 24 May 2013 00:00:00 GMT', 'x-amz-storage-class': 'REDUCED_REDUNDANCY' }, body: 'Welcome to Amazon S3.' }).authorization.endsWith('Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd'), 'S3 signature matches AWS\'s PUT example');

// ------------------------------------------------------------------ setup ---
const tokens = new Map([['lio_a', { id: 'amos', username: 'Amos' }], ['lio_b', { id: 'amos', username: 'Amos' }], ['lio_c', { id: 'other', username: 'Other' }]]);
const s3 = await fakeS3(9310), li = await fakeLichess(9311, tokens);
useFakes({ s3, lichess: li });
const { handle } = await import('./sync/handler.js');
const ORIGIN = 'http://localhost:8765';
async function call(body, { origin = ORIGIN, method = 'POST' } = {}) {
  const r = await handle({ httpMethod: method, headers: origin ? { Origin: origin } : {}, body: typeof body === 'string' ? body : JSON.stringify(body) });
  return { status: r.statusCode, headers: r.headers, json: r.body ? JSON.parse(r.body) : null };
}
let t = 1_700_000_000_000;
const attempt = (id, ok = true) => ({ u: `a-${id}`, id, h: 6, ok, pr: 1500, prd: 80, t: t += 1000 });
const prog = (...as) => normaliseProgress({ attempts: as });

// --------------------------------------------------------------- basics ---
let r = await call(null, { method: 'GET' });
check(r.status === 200 && r.json.ok && r.json.storage === 'ok' && r.json.missing.length === 0, 'GET answers ok, with every setting there and storage answering', JSON.stringify(r.json));
r = await call('', { method: 'OPTIONS' });
check(r.status === 204 && r.headers['Access-Control-Allow-Origin'] === ORIGIN, 'OPTIONS: CORS for the app');
r = await call({ token: 'lio_a', op: 'sync', full: true, data: {} }, { origin: 'https://evil.example' });
check(r.status === 403 && !r.headers['Access-Control-Allow-Origin'], 'other websites are refused');
r = await call({ token: 'lio_nope', op: 'sync', full: true, data: {} });
check(r.status === 401, 'an unknown Lichess login is refused');
r = await call('not json');
check(r.status === 400, 'bad JSON is refused');
r = await call({ token: 'lio_a', op: 'sync', full: true, data: { attempts: Array.from({ length: 60000 }, (_, i) => attempt(`x${i}`)) } });
check(r.status === 413, 'more than 5 MB is refused');

// ------------------------------------------------------- device A: first ---
const A = prog(attempt('p1'), attempt('p2'), attempt('p3'));
r = await call({ token: 'lio_a', op: 'sync', epoch: null, base: null, full: true, data: A, lines: [{ name: 'Vienna', moves: ['e4', 'e5', 'Nc3'] }] });
check(r.status === 200 && r.json.epoch && r.json.rev && r.json.data === null, 'first sync: stored, nothing to send back', JSON.stringify({ ...r.json, data: !!r.json.data }));
const stored = JSON.parse(s3.objects.get('users/amos.json'));
check(stored.data.attempts.length === 3 && !stored.data.ratings && stored.lines.length === 1, 'the copy holds the results and lines, without the recalculated ratings');
check(s3.log.every((x) => x.ok), 'every storage request was signed correctly', `${s3.log.length} requests`);
let a = { epoch: r.json.epoch, rev: r.json.rev, at: t };

// ------------------------------------------------- device B: first, full ---
const B = prog(attempt('q1'), attempt('q2'));
r = await call({ token: 'lio_b', op: 'sync', epoch: null, base: null, full: true, data: B, lines: [] });
check(r.status === 200 && r.json.epoch === a.epoch && r.json.data?.attempts?.length === 5, 'second device: gets the merged copy (5 puzzles) and the same epoch');
check(r.json.lines.length === 1, 'and the saved opening line');
let b = { epoch: r.json.epoch, rev: r.json.rev };

// ----------------------------------------- device A again: only the new ---
const A2 = mergeProgress(A, prog(attempt('p4')));
const delta = progressSince(A2, a.at);
check(delta.attempts.length === 1, 'a later sync sends only what is new', `${delta.attempts.length} result`);
r = await call({ token: 'lio_a', op: 'sync', epoch: a.epoch, base: a.rev, full: false, data: delta });
check(r.status === 200 && r.json.data?.attempts?.length === 6, 'device A: B synced in between, so A gets everything back (6)');
a.rev = r.json.rev;
r = await call({ token: 'lio_a', op: 'sync', epoch: a.epoch, base: a.rev, full: false, data: progressSince(A2, t) });
check(r.status === 200 && r.json.data === null, 'nothing new elsewhere: nothing sent back');
a.rev = r.json.rev;
r = await call({ token: 'lio_b', op: 'sync', epoch: b.epoch, base: b.rev, full: false, data: progressSince(B, t) });
check(r.status === 200 && r.json.data?.attempts?.length === 6, 'device B: gets A\'s new puzzle');
b.rev = r.json.rev;

// --------------------------------------------------- reset travels along ---
const reset = normaliseProgress({ ...A2, attempts: [], clearedAt: t += 1000 });
r = await call({ token: 'lio_a', op: 'sync', epoch: a.epoch, base: a.rev, full: false, data: progressSince(reset, t - 5000) });
check(r.status === 200 && JSON.parse(s3.objects.get('users/amos.json')).data.attempts.length === 0, 'a reset on one device clears the copy as well (as with backups)');
a.rev = r.json.rev;

// --------------------------------------------- delete, then need a full send ---
r = await call({ token: 'lio_a', op: 'delete' });
check(r.status === 200 && !s3.objects.has('users/amos.json'), 'delete removes the copy');
r = await call({ token: 'lio_b', op: 'sync', epoch: b.epoch, base: b.rev, full: false, data: progressSince(B, t) });
check(r.status === 409 && r.json.need === 'full', 'after a delete, a device that sends only new results is asked for everything');
r = await call({ token: 'lio_b', op: 'sync', epoch: b.epoch, base: b.rev, full: true, data: B });
check(r.status === 200 && r.json.epoch !== b.epoch && r.json.data === null, 'its full send starts a new copy (new epoch)');

// ------------------------------------------------- people are kept apart ---
r = await call({ token: 'lio_c', op: 'sync', epoch: null, base: null, full: true, data: prog(attempt('z1')) });
check(r.status === 200 && s3.objects.has('users/other.json') && JSON.parse(s3.objects.get('users/amos.json')).data.attempts.length === 2, 'another Lichess account gets its own copy');

// -------------------------------------------------- one at a time + limits ---
const many = await Promise.all([1, 2, 3, 4].map((i) => call({ token: 'lio_c', op: 'sync', epoch: r.json.epoch, base: null, full: false, data: prog(attempt(`c${i}`)) })));
check(many.every((x) => x.status === 200) && JSON.parse(s3.objects.get('users/other.json')).data.attempts.length === 5, 'four syncs at the same moment: none is lost (one at a time per person)');
let limited = false;
for (let i = 0; i < 130 && !limited; i++) limited = (await call({ token: 'lio_c', op: 'nothing' })).status === 429;
check(limited, 'too many requests from one person are slowed down');

s3.server.close(); li.server.close();
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
