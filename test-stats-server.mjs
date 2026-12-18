// The usage-count part of the sync function (sync/stats.js) in Node against a fake bucket: what a
// visit and a play report add to the day's totals, what is refused or ignored (bad fields, bots,
// floods), that nothing per device or IP address is stored, and the stats page's key.
//   node test-stats-server.mjs
import { fakeS3, fakeLichess, useFakes } from './sync/fakes.mjs';
import { cleanDomain, cleanPlay, fileFor } from './sync/stats.js';

let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };

const s3 = await fakeS3(9330), li = await fakeLichess(9331, new Map());
useFakes({ s3, lichess: li });
delete process.env.STATS_KEY;
process.env.COUNTS_PER_HOUR = '8';
const { handle } = await import('./sync/handler.js');
const ORIGIN = 'http://localhost:8765';
let ip = '10.0.0.1', ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1';
async function call(body, { origin = ORIGIN, method = 'POST' } = {}) {
  const headers = { 'X-Forwarded-For': `${ip}, 100.64.0.1`, 'User-Agent': ua };
  if (origin) headers.Origin = origin;
  const r = await handle({ httpMethod: method, headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
  return { status: r.statusCode, headers: r.headers, json: r.body ? JSON.parse(r.body) : null };
}
const file = fileFor(Date.now()), today = new Date().toISOString().slice(0, 10);
const month = () => JSON.parse(s3.objects.get(file) || 'null');
const day = () => month()?.days?.[today];

// ------------------------------------------------------------- helpers ---
check(cleanDomain('https://www.reddit.com/r/chess/comments/x') === 'reddit.com' && cleanDomain('Lichess.org') === 'lichess.org'
  && cleanDomain('localhost') === null && cleanDomain('a b.com') === null && cleanDomain('') === null, 'referring site: only the domain, lower case, without www');
const p = cleanPlay({ tactics: { n: 3, ok: 2, first: true, b: { 1500: [2, 1], 1600: [1, 1], 1550: [1, 1], 9000: [1, 0], 1700: [1, 2] } }, hacking: { n: 5, ok: 5 }, storm: { n: -1, ok: 0 } });
check(JSON.stringify(p) === JSON.stringify({ tactics: { n: 3, ok: 2, first: true, b: { 1500: [2, 1], 1600: [1, 1] } } }),
  'play report: only known modes, whole bands of 100, ok never more than n', JSON.stringify(p));

// ----------------------------------------------------------------- GET ---
let r = await call(null, { method: 'GET' });
check(r.json.counts === true && JSON.stringify(r.json.stats) === '["STATS_KEY"]' && r.json.feedback === true, 'GET says counting is there and that STATS_KEY is missing', JSON.stringify(r.json));

// --------------------------------------------------------------- count ---
r = await call({ op: 'count', visit: { new: true, week: true, month: true, dev: 'phone', app: 'browser', sync: false, beta: false, from: 'https://www.reddit.com/r/chess' } });
check(r.status === 200 && r.json.ok && r.headers['Access-Control-Allow-Origin'] === ORIGIN, 'a visit without a Lichess login is counted', JSON.stringify(r.json));
let d = day();
check(d && d.visits === 1 && d.new === 1 && d.week === 1 && d.month === 1 && d.dev.phone === 1 && d.app.browser === 1 && d.sync === 0 && d.from['reddit.com'] === 1,
  "the day's totals have the visit", JSON.stringify(d));
ip = '10.0.0.2';
await call({ op: 'count', visit: { new: false, week: false, month: true, dev: 'computer', app: 'installed', sync: true, beta: true, from: 'lichess.org' },
  play: { tactics: { n: 4, ok: 3, first: true, b: { 1400: [1, 1], 1500: [3, 2] } }, maia: { n: 1, ok: 0, first: true, b: { 1300: [1, 0] } } } });
await call({ op: 'count', play: { tactics: { n: 2, ok: 1, first: false, b: { 1500: [2, 1] } }, drills: { n: 5, ok: 5, first: true } } });
d = day();
check(d.visits === 2 && d.new === 1 && d.week === 1 && d.month === 2 && d.dev.computer === 1 && d.app.installed === 1 && d.sync === 1 && d.beta === 1,
  'a second device adds up', JSON.stringify(d));
check(!d.from['lichess.org'], 'a returning device sends no referring site (only new ones do)');
check(JSON.stringify(d.modes.tactics) === JSON.stringify({ dev: 1, n: 6, ok: 4, b: { 1400: [1, 1], 1500: [5, 3] } }),
  'puzzles add up per mode and rating band; devices per mode only count the first report of the day', JSON.stringify(d.modes.tactics));
check(d.modes.maia.n === 1 && d.modes.maia.b[1300][0] === 1 && d.modes.drills.n === 5 && JSON.stringify(d.modes.drills.b) === '{}', 'games and drills too');
const text = s3.objects.get(file);
check(!/10\.0\.0|iPhone|Mozilla/.test(text) && Object.keys(month()).join() === 'v,days', 'nothing per device: no IP address, no browser string, only totals');

r = await call({ op: 'count' });
check(r.status === 400, 'a report with nothing in it is refused');
r = await call({ op: 'count', visit: 'yes', play: { chess960: { n: 1, ok: 1 } } });
check(r.status === 400 && day().visits === 2, 'unknown modes and broken fields count nothing');
r = await call({ op: 'count', visit: { new: true, dev: 'fridge', app: 'browser', from: 'javascript:alert(1)' } });
d = day();
check(r.status === 200 && d.visits === 3 && !d.dev.fridge && !Object.keys(d.from).some((k) => /alert/.test(k)), 'unknown device kinds and odd referrers are left out, the visit still counts');

ua = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
r = await call({ op: 'count', visit: { new: true, dev: 'computer', app: 'browser' } });
check(r.status === 200 && day().visits === 3, 'bots get an answer but are not counted');
ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15';

r = await call({ op: 'count', visit: { new: true } }, { origin: 'https://evil.example' });
check(r.status === 403 && day().visits === 3, 'other websites cannot count');

ip = '10.0.0.9';
let last;
for (let i = 0; i < 10; i++) last = await call({ op: 'count', play: { drills: { n: 1, ok: 1, first: false } } });
check(last.status === 429 && day().modes.drills.n === 5 + 8, 'one sender: at most COUNTS_PER_HOUR reports an hour', `${last.status} ${day().modes.drills.n}`);

// several at once (one instance): none lost
ip = '10.0.1.';
await Promise.all(Array.from({ length: 6 }, (_, i) => { const h = { 'X-Forwarded-For': `10.0.1.${i}`, 'User-Agent': ua, Origin: ORIGIN };
  return handle({ httpMethod: 'POST', headers: h, body: JSON.stringify({ op: 'count', visit: { new: false, dev: 'tablet', app: 'browser' } }) }); }));
check(day().dev.tablet === 6 && day().visits === 9, 'reports at the same moment are all counted', JSON.stringify(day().dev));

// other referrers: at most 200 different ones a day, the rest as "other"
for (let i = 0; i < 205; i++) {
  ip = `10.2.${i}.1`;
  await call({ op: 'count', visit: { new: true, dev: 'phone', app: 'browser', from: `site${i}.example.com` } });
}
d = day();
check(Object.keys(d.from).length === 201 && d.from.other === 6, 'referring sites: at most 200 a day (reddit.com + 199), the rest as "other"', `${Object.keys(d.from).length} ${d.from.other}`);

// puzzles running low: { <mode>: <band> }, known modes and whole hundreds only
ip = '10.4.0.1';
r = await call({ op: 'count', low: { storm: 1500, blind: 1234, chess960: 1500, tactics: 'x' } });
check(r.status === 200 && JSON.stringify(day().lows) === '{"storm":{"1500":1}}', 'running low: counted per mode and band; odd bands and unknown modes left out', JSON.stringify(day().lows));
r = await call({ op: 'count', play: { storm: { n: 2, ok: 1, first: false } }, low: { storm: 1500, blind: 900 } });
check(r.status === 200 && day().lows.storm['1500'] === 2 && day().lows.blind['900'] === 1, 'running low can come with a play report', JSON.stringify(day().lows));
r = await call({ op: 'count', low: { chess960: 1500 } });
check(r.status === 400 && day().lows.storm['1500'] === 2, 'nothing known in it: refused, nothing counted');

// --------------------------------------------------------------- stats ---
r = await call({ op: 'stats', key: 'x' });
check(r.status === 503, 'stats page: not set up without STATS_KEY');
process.env.STATS_KEY = 'a-long-random-stats-key-0123456789';
r = await call({ op: 'stats', key: 'wrong' });
check(r.status === 403 && !r.json.months, 'stats page: a wrong key gets nothing');
r = await call({ op: 'stats', key: process.env.STATS_KEY });
check(r.status === 200 && r.json.months[file.slice(6, 13)]?.days?.[today]?.visits === day().visits, 'stats page: the right key gets every month', Object.keys(r.json.months || {}).join());
s3.objects.set('stats/2026-11.json', JSON.stringify({ v: 1, days: { '2026-11-30': { visits: 4 } } }));
s3.objects.set('stats/notes.txt', 'x');
r = await call({ op: 'stats', key: process.env.STATS_KEY });
check(r.json.months['2026-11']?.days['2026-11-30'].visits === 4 && !r.json.months.notes, 'stats page: older months too, nothing else');
check(Array.isArray(r.json.feedback) && Array.isArray(r.json.errors), 'stats page: it also gets the feedback and the errors (none here)', JSON.stringify([r.json.feedback, r.json.errors]));
ip = '10.3.0.1';
for (let i = 0; i < 10; i++) await call({ op: 'stats', key: `guess${i}` });
r = await call({ op: 'stats', key: process.env.STATS_KEY });
check(r.status === 429, 'after 10 wrong keys in an hour, one sender gets nothing more for a while');
ip = '10.3.0.2';
r = await call({ op: 'stats', key: process.env.STATS_KEY });
check(r.status === 200, '… other senders still can');
r = await call(null, { method: 'GET' });
check(r.json.stats === 'ready', 'GET: stats ready once STATS_KEY is set');
check(s3.log.every((x) => x.ok), 'every bucket request was signed correctly');

console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
