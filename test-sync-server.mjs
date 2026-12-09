// The sync function (sync/handler.js) in Node against fakes (sync/fakes.mjs): S3 signatures (also
// against AWS's published examples), whose progress it is (Lichess), bad logins, origins, limits.
// Protocol 2: sealed packages (the server never reads them; any new kind of data travels), each
// device gets only what it hasn't had, "need full", a combined copy replaces the packages it covers
// (never from an older app build), compaction requests, delete, people kept apart, one at a time.
// Old app versions (protocol 1) keep syncing, and a stored copy of format 1 carries over.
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
const tokens = new Map([['lio_a', { id: 'amos', username: 'Amos' }], ['lio_b', { id: 'amos', username: 'Amos' }], ['lio_c', { id: 'other', username: 'Other' }], ['lio_d', { id: 'olduser', username: 'Old' }]]);
const s3 = await fakeS3(9310), li = await fakeLichess(9311, tokens);
useFakes({ s3, lichess: li });
process.env.COMPACT_PKGS = '6';
const { handle } = await import('./sync/handler.js');
const ORIGIN = 'http://localhost:8765';
async function call(body, { origin = ORIGIN, method = 'POST' } = {}) {
  const r = await handle({ httpMethod: method, headers: origin ? { Origin: origin } : {}, body: typeof body === 'string' ? body : JSON.stringify(body) });
  return { status: r.statusCode, headers: r.headers, json: r.body ? JSON.parse(r.body) : null };
}
let t = 1_700_000_000_000;
const attempt = (id, ok = true) => ({ u: `a-${id}`, id, h: 6, ok, pr: 1500, prd: 80, t: t += 1000 });
const prog = (...as) => normaliseProgress({ attempts: as });
const stored = (who = 'amos') => JSON.parse(s3.objects.get(`users/${who}.json`) || 'null');
// what a device makes of a reply: base and packages merged (as src/sync.js does)
const mergeReply = (r) => [r.base, ...r.pkgs].filter(Boolean).reduce((acc, x) => mergeProgress(acc, normaliseProgress(x.data)), normaliseProgress({}));

// --------------------------------------------------------------- basics ---
let r = await call(null, { method: 'GET' });
check(r.status === 200 && r.json.ok && r.json.protocol === 2 && r.json.storage === 'ok' && r.json.missing.length === 0, 'GET answers ok, protocol 2, every setting there and storage answering', JSON.stringify(r.json));
r = await call('', { method: 'OPTIONS' });
check(r.status === 204 && r.headers['Access-Control-Allow-Origin'] === ORIGIN, 'OPTIONS: CORS for the app');
r = await call({ token: 'lio_a', op: 'sync2', full: true, pkg: {} }, { origin: 'https://evil.example' });
check(r.status === 403 && !r.headers['Access-Control-Allow-Origin'], 'other websites are refused');
r = await call({ token: 'lio_nope', op: 'sync2', full: true, pkg: {} });
check(r.status === 401, 'an unknown Lichess login is refused');
r = await call('not json');
check(r.status === 400, 'bad JSON is refused');
r = await call({ token: 'lio_a', op: 'sync2', full: true, pkg: { data: { attempts: Array.from({ length: 60000 }, (_, i) => attempt(`x${i}`)) } } });
check(r.status === 413, 'more than 5 MB is refused');

// ------------------------------------------------------- device A: first ---
const FV1 = 20261209000000, FV2 = 20261210000000;
const A = prog(attempt('p1'), attempt('p2'), attempt('p3'));
r = await call({ token: 'lio_a', op: 'sync2', epoch: null, have: 0, fv: FV1, full: true, pkg: { data: A, lines: [{ name: 'Vienna', moves: ['e4', 'e5', 'Nc3'] }] } });
check(r.status === 200 && r.json.epoch && r.json.seq === 1 && !r.json.base && r.json.pkgs.length === 0, 'first sync: stored as package 1, nothing to send back', JSON.stringify(r.json));
check(stored().v === 2 && stored().pkgs[0].pkg.data.attempts.length === 3 && stored().pkgs[0].pkg.lines.length === 1, 'the package is stored as it came');
check(s3.log.every((x) => x.ok), 'every storage request was signed correctly', `${s3.log.length} requests`);
const a = { epoch: r.json.epoch, have: r.json.seq };

// ------------------------------------------------- device B: first, full ---
const B = prog(attempt('q1'), attempt('q2'));
r = await call({ token: 'lio_b', op: 'sync2', epoch: null, have: 0, fv: FV1, full: true, pkg: { data: B, lines: [] } });
check(r.status === 200 && r.json.epoch === a.epoch && r.json.pkgs.length === 1 && mergeReply(r.json).attempts.length === 3, 'second device: gets A\'s package (3 puzzles), not its own, and the same epoch');
check(r.json.pkgs[0].lines.length === 1, 'and the saved opening line');
const b = { epoch: r.json.epoch, have: r.json.seq };

// ----------------------------------------- device A again: only the new ---
const A2 = mergeProgress(A, prog(attempt('p4')));
r = await call({ token: 'lio_a', op: 'sync2', epoch: a.epoch, have: a.have, fv: FV1, pkg: { data: progressSince(A2, t - 1500), lines: [] } });
check(r.status === 200 && r.json.pkgs.length === 1 && mergeReply(r.json).attempts.length === 2, 'device A: gets only B\'s package (2 puzzles)');
a.have = r.json.seq;
r = await call({ token: 'lio_a', op: 'sync2', epoch: a.epoch, have: a.have, fv: FV1 });
check(r.status === 200 && r.json.pkgs.length === 0 && r.json.seq === a.have, 'nothing new anywhere: nothing sent, nothing stored');
r = await call({ token: 'lio_b', op: 'sync2', epoch: b.epoch, have: b.have, fv: FV1 });
check(r.status === 200 && mergeReply(r.json).attempts.length === 1 && mergeReply(r.json).attempts[0].id === 'p4', 'device B: gets A\'s new puzzle');
b.have = r.json.seq;

// ------------------------------------------- unknown kinds of data travel ---
const future = { attempts: [], drills: [{ u: 'd1', t: t += 1000, d: 'colour', s: 20, m: 0 }], someday: { kind: 'anything', list: [1, 2, 3] } };
r = await call({ token: 'lio_a', op: 'sync2', epoch: a.epoch, have: a.have, fv: FV1, pkg: { data: future, lines: [] } });
a.have = r.json.seq;
r = await call({ token: 'lio_b', op: 'sync2', epoch: b.epoch, have: b.have, fv: FV1 });
check(JSON.stringify(r.json.pkgs[0].data) === JSON.stringify(future), 'a package arrives exactly as it was sent, whatever is in it (drill scores, kinds of data still to come)');
b.have = r.json.seq;

// ------------------------------------------------------------ need full ---
r = await call({ token: 'lio_b', op: 'sync2', epoch: 'old-epoch', have: 3, fv: FV1, pkg: { data: B } });
check(r.status === 409 && r.json.need === 'full', 'a device that doesn\'t know the current copy is asked for everything');

// ----------------------------------------------- combined copy (compact) ---
for (let i = 0; i < 4; i++) { r = await call({ token: 'lio_a', op: 'sync2', epoch: a.epoch, have: a.have, fv: FV1, pkg: { data: prog(attempt(`m${i}`)) } }); a.have = r.json.seq; }
check(r.json.compact === true && stored().pkgs.length > 6, 'more than 6 packages (COMPACT_PKGS here): the device is asked for a combined copy', `${stored().pkgs.length} packages`);
const all = mergeProgress(A2, prog(...stored().pkgs.flatMap((p) => p.pkg.data?.attempts || [])));
// B (still on the old build FV1) may not replace packages from the newer build FV2
r = await call({ token: 'lio_a', op: 'sync2', epoch: a.epoch, have: a.have, fv: FV2, pkg: { data: prog(attempt('n1')) } });
a.have = r.json.seq;
r = await call({ token: 'lio_b', op: 'sync2', epoch: b.epoch, have: b.have, fv: FV1 });
b.have = r.json.seq;
check(r.json.compact === false, 'an older app build is not asked for a combined copy');
r = await call({ token: 'lio_b', op: 'sync2', epoch: b.epoch, have: b.have, fv: FV1, base: { upTo: b.have, pkg: { data: { attempts: [] } } } });
check(stored().base === null && stored().pkgs.length >= 8, 'and its combined copy is refused (it could drop what the newer build stored)');
r = await call({ token: 'lio_a', op: 'sync2', epoch: a.epoch, have: a.have, fv: FV2, pkg: { data: prog(attempt('n2')) }, base: { upTo: a.have, pkg: { data: all, lines: [{ name: 'Vienna', moves: ['e4', 'e5', 'Nc3'] }] } } });
const s = stored();
check(s.base?.upTo === a.have && s.pkgs.length === 1 && s.pkgs[0].n === a.have + 1, 'the newest build\'s combined copy replaces every package it covers; its new package stays', JSON.stringify({ upTo: s.base?.upTo, pkgs: s.pkgs.map((p) => p.n) }));
a.have = r.json.seq;
r = await call({ token: 'lio_b', op: 'sync2', epoch: b.epoch, have: b.have, fv: FV2 });
check(!r.json.base && r.json.pkgs.length === 1, 'a device that had everything up to the combined copy gets only the package after it');
r = await call({ token: 'lio_b', op: 'sync2', epoch: b.epoch, have: 0, fv: FV2 });
check(r.json.base && mergeReply(r.json).attempts.length === all.attempts.length + 1, 'a device that starts over (have 0, e.g. after an app update) gets the combined copy and what came after', `${mergeReply(r.json).attempts.length}`);

// ------------------------------------------------- old app versions (v1) ---
r = await call({ token: 'lio_b', op: 'sync', epoch: b.epoch, base: 'x', full: false, data: prog(attempt('old1')), lines: [] });
check(r.status === 200 && r.json.rev && r.json.data.attempts.some((x) => x.id === 'old1') && r.json.data.attempts.some((x) => x.id === 'n2') && !r.json.data.ratings, 'an app from before protocol 2 still syncs: it gets the whole copy, merged here');
r = await call({ token: 'lio_a', op: 'sync2', epoch: a.epoch, have: a.have, fv: FV2 });
check(mergeReply(r.json).attempts.some((x) => x.id === 'old1'), 'and what it sent reaches the new apps');
a.have = r.json.seq;
r = await call({ token: 'lio_b', op: 'sync', epoch: 'nope', full: false, data: {} });
check(r.status === 409, 'old apps: an unknown copy still asks for everything');
// a copy stored in format 1 (before protocol 2) carries over
s3.objects.set('users/olduser.json', JSON.stringify({ v: 1, epoch: 'E1', rev: 'R1', at: t, lines: [{ name: 'Old line', moves: ['d4'] }], data: prog(attempt('o1'), attempt('o2')) }));
r = await call({ token: 'lio_d', op: 'sync2', epoch: 'E1', have: 0, fv: FV2, pkg: { data: prog(attempt('o3')) } });
check(r.status === 200 && r.json.epoch === 'E1' && r.json.base?.data.attempts.length === 2 && r.json.base.lines.length === 1 && stored('olduser').v === 2,
  'a format-1 copy becomes the base of format 2, with the same epoch (no device has to send everything)', JSON.stringify(r.json).slice(0, 120));

// --------------------------------------------------- reset travels along ---
const reset = normaliseProgress({ clearedAt: t += 1000 });
r = await call({ token: 'lio_a', op: 'sync2', epoch: a.epoch, have: a.have, fv: FV2, pkg: { data: progressSince(reset, t - 5000) } });
r = await call({ token: 'lio_b', op: 'sync2', epoch: b.epoch, have: 0, fv: FV2 });
check(mergeReply(r.json).attempts.length === 0, 'a reset on one device clears the results for the others (in the app\'s merge)');

// --------------------------------------------- delete, then need a full send ---
r = await call({ token: 'lio_a', op: 'delete' });
check(r.status === 200 && !s3.objects.has('users/amos.json'), 'delete removes the copy');
r = await call({ token: 'lio_b', op: 'sync2', epoch: b.epoch, have: b.have, fv: FV2, pkg: { data: B } });
check(r.status === 409 && r.json.need === 'full', 'after a delete, a device that sends only new results is asked for everything');
r = await call({ token: 'lio_b', op: 'sync2', epoch: b.epoch, have: b.have, fv: FV2, full: true, pkg: { data: B } });
check(r.status === 200 && r.json.epoch !== b.epoch && r.json.seq === 1 && !r.json.base && !r.json.pkgs.length, 'its full send starts a new copy (new epoch)');

// ------------------------------------------------- people are kept apart ---
r = await call({ token: 'lio_c', op: 'sync2', epoch: null, have: 0, fv: FV2, full: true, pkg: { data: prog(attempt('z1')) } });
check(r.status === 200 && s3.objects.has('users/other.json') && stored().pkgs.length === 1, 'another Lichess account gets its own copy');

// -------------------------------------------------- one at a time + limits ---
const ce = r.json.epoch;
const many = await Promise.all([1, 2, 3, 4].map((i) => call({ token: 'lio_c', op: 'sync2', epoch: ce, have: 1, fv: FV2, pkg: { data: prog(attempt(`c${i}`)) } })));
check(many.every((x) => x.status === 200) && stored('other').pkgs.length === 5 && new Set(many.map((x) => x.json.seq)).size === 4, 'four syncs at the same moment: none is lost (one at a time per person)');
let limited = false;
for (let i = 0; i < 130 && !limited; i++) limited = (await call({ token: 'lio_c', op: 'nothing' })).status === 429;
check(limited, 'too many requests from one person are slowed down');

s3.server.close(); li.server.close();
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
