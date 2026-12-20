// The anonymous usage count (src/counter.js) and the private stats page (statistics.html): what the app
// sends to the sync function (a visit once a day: new or returning, first this week/month, device
// kind, installed app, sync, beta, where a new device came from; per mode what was played, with
// rating bands, when the page is left), what it never sends (no ID), when it doesn't count (automated
// browsers without the test flag, the claude.ai preview frame, "Don't count this device"), the privacy
// wording, a mode running out of puzzles near your rating (low, once a day), and the stats page (key,
// numbers, charts, tables, CSV, problems, feedback). The sync function is answered from here (request
// interception), so nothing leaves the test machine.
//   Needs dist/ on :8765.   node test-counter.mjs
import puppeteer from 'puppeteer-core';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const errors = [];
let sent = [];
let statsAnswer = { status: 200, body: { months: {} } };
const ORIGIN = 'http://localhost:8765';
const SCW = /\.functions\.fnc\.fr-par\.scw\.cloud$/;

async function newPage(ctx, { width = 1280, height = 900, testFlag = true } = {}) {
  const page = await ctx.newPage(); await page.setViewport({ width, height });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/jsdelivr|Failed to load resource/.test(m.text() + (m.location()?.url || ''))) errors.push(m.text()); });
  if (testFlag) await page.evaluateOnNewDocument(() => { try { localStorage.setItem('bt.test.count', '1'); } catch { /* */ } });
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    if (!SCW.test(new URL(req.url()).hostname)) return req.continue();
    if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: { 'access-control-allow-origin': ORIGIN, 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'Content-Type' } });
    const body = JSON.parse(req.postData() || 'null');
    sent.push({ type: req.resourceType(), ct: req.headers()['content-type'], body });
    const a = body?.op === 'stats' ? (body.key === 'right-key' ? statsAnswer : { status: 403, body: { error: 'key' } }) : { status: 200, body: { ok: true } };
    req.respond({ status: a.status, contentType: 'application/json', headers: { 'access-control-allow-origin': ORIGIN }, body: JSON.stringify(a.body) });
  });
  return page;
}
const counts = () => sent.filter((x) => x.body?.op === 'count');
const visits = () => counts().filter((x) => x.body.visit);
const ready = (page) => page.waitForFunction(() => window.__bt, { timeout: 60000 });
const pad = (n) => String(n).padStart(2, '0');
const d = new Date(), today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// ---------------------------------------------------------- first visit ---
let ctx = await b.createBrowserContext();
let page = await newPage(ctx);
await page.goto(`${ORIGIN}/`, { waitUntil: 'networkidle0', referer: 'http://www.reddit.com/r/chess/comments/abc' });   // (http: a https page wouldn't pass it to http://localhost)
await ready(page); await wait(500);
check(visits().length === 1, 'first visit: one visit report', String(visits().length));
let v = visits()[0]?.body;
check(v && v.visit.new === true && v.visit.week === true && v.visit.month === true, 'first visit: new, and first this week and month', JSON.stringify(v?.visit));
check(v && v.visit.dev === 'computer' && v.visit.app === 'browser' && v.visit.sync === false && v.visit.beta === false, 'device kind, browser (not installed), sync off, not the beta');
check(v && v.visit.from === 'www.reddit.com', 'a new device says where it came from (the domain only)', v?.visit.from);
check(v && Object.keys(v).sort().join() === 'op,visit' && Object.keys(v.visit).sort().join() === 'app,beta,dev,from,month,new,sync,week',
  'nothing else is sent: no ID, no date, no address', JSON.stringify(v));
check(visits()[0]?.ct?.startsWith('text/plain'), 'sent as text/plain (no preflight request)');
const st = await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.count')));
check(st.d === today && /^\d{4}-W\d\d$/.test(st.w) && st.m === today.slice(0, 7) && !('from' in st) && !('fresh' in st),
  'the device keeps only the dates of its last report', JSON.stringify(st));

await page.reload({ waitUntil: 'networkidle0' }); await ready(page); await wait(400);
check(visits().length === 1, 'opening again the same day: no second visit');

// --------------------------------------------------------------- playing ---
await page.evaluate(() => window.__bt.showTab('train'));
await page.waitForFunction(() => window.__bt.cur, { timeout: 30e3 });
const r1 = await page.evaluate(() => window.__bt.cur.p.rating);
await page.click('#btn-solution'); await wait(300);
await page.click('#btn-next'); await page.waitForFunction((id) => window.__bt.cur && window.__bt.cur.p.rating != null && !window.__bt.cur.done, { timeout: 30e3 });
const r2 = await page.evaluate(() => window.__bt.cur.p.rating);
await page.click('#btn-solution'); await wait(300);
const pend = await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.count')).pend);
const band = (r) => String(Math.floor(r / 100) * 100);
check(pend?.tactics?.n === 2 && pend.tactics.ok === 0, 'two puzzles given up in Visualisation tactics are waiting to be sent', JSON.stringify(pend));
const bands = pend?.tactics?.b || {};
check(Object.values(bands).reduce((a, [n]) => a + n, 0) === 2 && bands[band(r1)] && bands[band(r2)], 'with the bands of their ratings', `${r1} ${r2} ${JSON.stringify(bands)}`);
check(counts().length === 1, 'nothing is sent while playing');
const before = counts().length;
await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
await wait(500);
const play = counts().slice(before).find((x) => x.body.play);
check(play && play.body.play.tactics?.n === 2 && play.body.play.tactics.first === true && !play.body.visit, 'leaving the page sends what was played (first report of this mode today)', JSON.stringify(play?.body));
check(play?.type === 'ping', '… with sendBeacon', play?.type);
const st2 = await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.count')));
check(!st2.pend?.tactics && st2.used?.m?.includes('tactics'), 'sent reports are forgotten; the mode is marked as reported today', JSON.stringify(st2));
await page.click('#btn-next'); await page.waitForFunction(() => window.__bt.cur && !window.__bt.cur.done, { timeout: 30e3 });
await page.click('#btn-solution'); await wait(300);
await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide'))); await wait(400);
const play2 = counts().at(-1).body.play?.tactics;
check(play2?.n === 1 && play2.first === false, 'the next report of the same mode that day is not "first"', JSON.stringify(play2));
const n0 = counts().length;
await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide'))); await wait(300);
check(counts().length === n0, 'nothing to report: nothing sent');

// ------------------------------------------------------------- next day ---
await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('bt.v1.count')); s.d = '2000-01-01'; localStorage.setItem('bt.v1.count', JSON.stringify(s)); });
await page.reload({ waitUntil: 'networkidle0' }); await ready(page); await wait(400);
v = visits().at(-1)?.body;
check(visits().length === 2 && v.visit.new === false && v.visit.week === false && v.visit.month === false && !('from' in v.visit),
  'another day, same week: a returning visit, not first this week or month, no referring site', JSON.stringify(v?.visit));
await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('bt.v1.count')); Object.assign(s, { d: '2000-01-01', w: '2000-W01', m: '2000-01' }); localStorage.setItem('bt.v1.count', JSON.stringify(s)); });
await page.reload({ waitUntil: 'networkidle0' }); await ready(page); await wait(400);
v = visits().at(-1)?.body;
check(visits().length === 3 && v.visit.week === true && v.visit.month === true && v.visit.new === false, 'a new week and month: first this week and month again');

// -------------------------------------------------------- not counting ---
await page.evaluate(() => window.__bt.showTab('settings')); await wait(200);
check(/counts anonymously/.test(await page.$eval('#privacy-box', (e) => e.textContent)) && /never your IP address/.test(await page.$eval('#privacy-box', (e) => e.textContent)),
  'Settings → Privacy says what is counted');
check(!/no cookies, analytics/.test(await page.$eval('#privacy-box', (e) => e.textContent)), 'Privacy no longer says "no analytics"');
check(/counts anonymously how much it is used/.test(await page.$eval('#pane-about', (e) => e.textContent)), 'About mentions the count');
await page.$eval('#advanced-box', (e) => { e.open = true; });
check(await page.$eval('#set-nocount', (e) => !!(e.offsetWidth || e.offsetHeight) && !e.checked), 'Settings → Advanced: "Don\'t count this device", off');
await page.click('#set-nocount'); await wait(100);
check(await page.evaluate(() => localStorage.getItem('bt.v1.nocount')) === '1', 'switched on: kept on this device');
await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('bt.v1.count')); s.d = '2000-01-01'; localStorage.setItem('bt.v1.count', JSON.stringify(s)); });
let n1 = counts().length;
await page.reload({ waitUntil: 'networkidle0' }); await ready(page); await wait(400);
await page.evaluate(() => window.__bt.showTab('train'));
await page.waitForFunction(() => window.__bt.cur, { timeout: 30e3 });
await page.click('#btn-solution'); await wait(200);
await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide'))); await wait(300);
check(counts().length === n1, 'with "Don\'t count this device": nothing sent at all');
await page.evaluate(() => window.__bt.showTab('settings'));
await page.$eval('#advanced-box', (e) => { e.open = true; });
check(await page.$eval('#set-nocount', (e) => e.checked), 'the switch shows it is on');
await page.click('#set-nocount');
await page.reload({ waitUntil: 'networkidle0' }); await ready(page); await wait(400);
check(counts().length === n1 + 1, 'switched off again: counted the next time the app opens');
await ctx.close();

// automated browser without the test flag (the other tests): not counted
sent = [];
ctx = await b.createBrowserContext();
page = await newPage(ctx, { testFlag: false });
await page.goto(`${ORIGIN}/`, { waitUntil: 'networkidle0' }); await ready(page); await wait(400);
check(counts().length === 0, 'automated browsers are not counted (unless a test asks)');
await ctx.close();

// inside a frame (the claude.ai preview): not counted
ctx = await b.createBrowserContext();
page = await newPage(ctx);
await page.goto(`${ORIGIN}/statistics.html`, { waitUntil: 'domcontentloaded' });
await page.evaluate((u) => { document.body.innerHTML = `<iframe src="${u}" style="width:800px;height:600px"></iframe>`; }, `${ORIGIN}/`);
await wait(2500);
check(counts().length === 0, 'inside a frame (the claude.ai preview): not counted');
await ctx.close();

// a phone, installed as an app
ctx = await b.createBrowserContext();
page = await newPage(ctx, { width: 390, height: 844 });
await page.emulateMediaFeatures([{ name: 'display-mode', value: 'standalone' }]).catch(() => {});
const cdp = await page.createCDPSession();
await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await cdp.send('Emulation.setEmitTouchEventsForMouse', { enabled: true });
await page.evaluateOnNewDocument(() => { const mm = window.matchMedia.bind(window); window.matchMedia = (q) => (/pointer: coarse|display-mode: standalone/.test(q) ? { matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } : mm(q)); });
await page.emulate({ viewport: { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1' });
await page.goto(`${ORIGIN}/`, { waitUntil: 'networkidle0' }); await ready(page); await wait(500);
v = visits().at(-1)?.body;
check(v && v.visit.dev === 'phone' && v.visit.app === 'installed' && !('from' in v.visit), 'a phone, installed as an app (no referring site: none)', JSON.stringify(v?.visit));
await ctx.close();

// ---------------------------------------------------------- running low ---
// (tests load every part at once: Blind tactics has all of its puzzles here)
sent = [];
ctx = await b.createBrowserContext();
page = await newPage(ctx);
await page.goto(`${ORIGIN}/`, { waitUntil: 'networkidle0' }); await ready(page); await wait(300);
const cstate = () => page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.count')) || {});
const nextBlind = async () => {
  await page.click('#btn-solution'); await wait(200);
  await page.click('#btn-next'); await page.waitForFunction(() => window.__bt.cur?.mode === 'blind' && !window.__bt.cur.done, { timeout: 30e3 }); await wait(200);
};
await page.evaluate(() => window.__bt.showTab('blind'));
await page.waitForFunction(() => window.__bt.cur?.mode === 'blind' && !window.__bt.parts.busy, { timeout: 60e3 });
await page.click('#guide-ok').catch(() => {}); await wait(100);
await nextBlind();
check(!(await cstate()).low, 'Blind tactics, plenty of new puzzles near your rating: nothing to report');
// a very strong player: hardly any puzzles near their rating
const strong = await page.evaluate(() => {
  const P = window.__bt.pool(undefined, null, false, undefined, 'blind');
  const r = Math.min(3550, Math.max(...P.map((p) => p.rating)) + 250);
  window.__bt.progress.ratings.blind = { r, rd: 60, vol: 0.06, n: 300, w: 150, best: r, hist: [] };
  return r;
});
const strongBand = Math.min(3500, Math.floor(strong / 100) * 100);
await nextBlind();
check((await cstate()).low?.blind === strongBand, 'every part here and fewer than 30 new puzzles near your rating: the mode and band wait for the next report', `${strong} ${JSON.stringify((await cstate()).low)}`);
let nb = counts().length;
await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide'))); await wait(400);
const lowRep = counts().slice(nb).find((x) => x.body.low);
check(lowRep && JSON.stringify(lowRep.body.low) === JSON.stringify({ blind: strongBand }) && lowRep.body.play?.blind?.n >= 1 && Object.keys(lowRep.body).sort().join() === 'low,op,play',
  'leaving the page sends it with what was played (nothing else)', JSON.stringify(lowRep?.body));
let cs = await cstate();
check(!cs.low && cs.lowDone?.m?.includes('blind'), 'sent: remembered for today', JSON.stringify(cs));
await nextBlind();
nb = counts().length;
await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide'))); await wait(400);
check(!(await cstate()).low && counts().slice(nb).every((x) => !x.body.low), 'the same mode at most once a day');
await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('bt.v1.count')); s.lowDone.d = '2000-01-01'; localStorage.setItem('bt.v1.count', JSON.stringify(s)); });
await page.evaluate(() => window.__bt.showTab('settings')); await wait(100);
await page.$eval('#advanced-box', (e) => { e.open = true; });
await page.click('#set-nocount'); await wait(100);
await page.evaluate(() => window.__bt.showTab('blind')); await wait(300);
await nextBlind();
check(!(await cstate()).low, 'with "Don\'t count this device": nothing noted');
check(/when a mode runs out of puzzles near your rating/.test(await page.$eval('#privacy-box', (e) => e.textContent)), 'Settings → Privacy says so');
await ctx.close();

// ------------------------------------------------------------ stats page ---
const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
const months = {};
const put = (dd, x) => { (months[dd.slice(0, 7)] ||= { v: 1, days: {} }).days[dd] = x; };
put(day(0), { visits: 5, new: 2, week: 2, month: 1, dev: { phone: 3, computer: 2 }, app: { installed: 1, browser: 4 }, sync: 1, beta: 0, from: { 'reddit.com': 1 },
  modes: { tactics: { dev: 3, n: 40, ok: 30, b: { 1400: [10, 9], 1500: [20, 15], 1700: [10, 6] } }, maia: { dev: 1, n: 2, ok: 1, b: { 1300: [2, 1] } }, drills: { dev: 1, n: 3, ok: 3, b: {} } } });
put(day(1), { visits: 3, new: 1, week: 1, month: 1, dev: { computer: 3 }, app: { browser: 3 }, sync: 0, beta: 1, from: {},
  modes: { blind: { dev: 1, n: 12, ok: 8, b: { 1500: [12, 8] } } }, lows: { storm: { 2400: 2 }, blind: { 1900: 1 } } });
months[day(0).slice(0, 7)].days[day(0)].lows = { storm: { 2400: 1 } };
put(day(45), { visits: 7, new: 7, week: 7, month: 7, dev: { phone: 7 }, app: { browser: 7 }, sync: 0, beta: 0, from: { 'lichess.org': 5 }, modes: {} });
const fbList = Array.from({ length: 12 }, (_, i) => ({ at: new Date(Date.now() - i * 3600e3).toISOString(), message: i ? `Message ${i}` : 'Newest <b>bold</b> & "quoted"\nsecond line',
  email: i % 2 ? '' : `p${i}@example.org`, build: '2026.12.18.2' }));
const errList = [{ day: day(2), n: 3, kinds: { 'sync: storage PUT 503 SlowDown': 2, 'feedback: lichess 502': 1 } }];
statsAnswer = { status: 200, body: { months, feedback: fbList, errors: errList } };
sent = [];
ctx = await b.createBrowserContext();
page = await newPage(ctx);
const errs0 = errors.length;
await page.goto(`${ORIGIN}/statistics.html`, { waitUntil: 'networkidle0' }); await wait(200);
const vis = (sel) => page.$eval(sel, (e) => !!(e.offsetWidth || e.offsetHeight)).catch(() => false);
const txt = (sel) => page.$eval(sel, (e) => (e instanceof SVGElement ? [...e.querySelectorAll('text')].map((x) => x.textContent).join(' ') : e.innerText).replace(/\s+/g, ' ').trim()).catch(() => '');
check(await vis('#login') && !(await vis('#app')), 'stats page: asks for the key first');
check(await page.$eval('meta[name="robots"]', (e) => e.content) === 'noindex, nofollow', 'stats page: not for search engines');
await page.type('#key', 'wrong-key'); await page.click('#login-form button'); await wait(400);
check(/not right/.test(await txt('#login-msg')) && !(await page.evaluate(() => localStorage.getItem('bt.stats.key'))), 'a wrong key: says so, remembers nothing');
await page.$eval('#key', (e) => { e.value = ''; });
await page.type('#key', 'right-key'); await page.click('#login-form button'); await wait(500);
check(await vis('#app') && !(await vis('#login')), 'the right key: the numbers');
check(await page.evaluate(() => localStorage.getItem('bt.stats.key')) === 'right-key', 'the key is remembered in this browser');
const probs = await txt('#c-problems');
check(/Function errors/.test(probs) && new RegExp(`${day(2)} 3 sync: storage PUT 503 SlowDown \\(2×\\) feedback: lichess 502 \\(1×\\)`).test(probs), 'Problems: function errors per day, with what failed', probs);
check(/Running low on puzzles/.test(probs) && new RegExp(`Blind storm 2400–2499 3 ${day(0)}`).test(probs) && new RegExp(`Blind tactics 1900–1999 1 ${day(1)}`).test(probs), 'Problems: modes running low per band, summed over the period, latest first', probs);
check(await page.$$eval('#c-feedback .fb', (x) => x.length) === 10 && /Feedback \(12\)/.test(await txt('#c-feedback h2')), 'Feedback: the newest 10 of 12');
const fb0 = await page.$eval('#c-feedback .fb', (e) => ({ msg: e.querySelector('.msg').textContent, bold: !!e.querySelector('.msg b'), href: e.querySelector('a')?.getAttribute('href'), meta: e.querySelector('.meta').textContent }));
check(fb0.msg === 'Newest <b>bold</b> & "quoted"\nsecond line' && !fb0.bold, 'the message as typed (no HTML), line breaks kept', JSON.stringify(fb0));
check(fb0.href === 'mailto:p0@example.org?subject=Re%3A%20your%20visuallychess%20feedback' && /app 2026\.12\.18\.2/.test(fb0.meta), 'a reply link and the app version', JSON.stringify(fb0));
check(/no email address given/.test(await page.$$eval('#c-feedback .fb .meta', (x) => x[1].textContent)), 'without an address: says so');
await page.click('#fb-all'); await wait(100);
check(await page.$$eval('#c-feedback .fb', (x) => x.length) === 12 && !(await page.$('#fb-all')), 'Show all: every message');
const tiles = await txt('#tiles');
check(/Devices today 5 2 new/.test(tiles) && /Devices this week/.test(tiles) && /New devices 3 last 30 days/.test(tiles) && /Puzzles and games 57/.test(tiles), 'tiles: today, week, month, new, played', tiles);
check(await page.$$eval('#c-visits svg path.m', (x) => x.length) >= 3, 'devices per day: columns (new and returning)');
check(await page.$$eval('#c-visits .legend span', (x) => x.length) === 2, 'with a legend');
check(/Visualisation tactics 40/.test(await txt('#c-modes svg')) && /Blind tactics 12/.test(await txt('#c-modes svg')), 'per mode: names and numbers', await txt('#c-modes svg'));
check(await page.$$eval('#c-ratings svg .hit', (x) => x.length) === 4, 'ratings: one column per band from 1400 to 1700 (Maia left out of "all")');
await page.select('#r-mode', 'maia'); await wait(100);
check(await page.$$eval('#c-ratings svg .hit', (x) => x.length) === 1 && /Won/.test(await txt('#c-ratings .legend')), 'ratings: Maia\'s games on their own, won / not won');
check(/Phone/.test(await txt('#c-devices svg')) && /63%/.test(await txt('#c-devices svg')), 'devices: shares of device-days', await txt('#c-devices svg'));
check(/reddit\.com/.test(await txt('#c-from svg')) && /Direct or unknown/.test(await txt('#c-from svg')) && !/lichess\.org/.test(await txt('#c-from svg')), 'where new devices came from (in the last 30 days)');
await page.click('#range button[data-days="90"]'); await wait(150);
check(/lichess\.org/.test(await txt('#c-from svg')) && /New devices 10/.test(await txt('#tiles')), '90 days: the older day is in');
const box = await page.$('#c-visits svg .hit:last-of-type');
await page.$eval('#c-visits', (e) => e.scrollIntoView({ block: 'center' })); await wait(100);   // (below Problems and Feedback)
const bb = await page.$eval('#c-visits svg', (s) => { const r = [...s.querySelectorAll('.hit')].at(-1).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
await page.mouse.move(bb.x - 3, bb.y - 3); await page.mouse.move(bb.x, bb.y); await wait(150);
check(/5 devices: 3 returning, 2 new/.test(await txt('#c-visits .tip')), 'hover: a tooltip with the day\'s numbers', await txt('#c-visits .tip'));
await page.click('#c-visits details summary'); await wait(50);
check(await page.$$eval('#c-visits table tbody tr', (x) => x.length) === 90, 'every chart has a table view');
await page.click('#c-unique [data-per="month"]'); await wait(100);
check(/Different devices per month/.test(await txt('#c-unique h2')), 'devices per week ↔ per month');
const client = await page.createCDPSession();
await client.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: '/tmp/vc-csv' }).catch(() => {});
await page.evaluate(() => { window.__csv = null; const o = URL.createObjectURL; URL.createObjectURL = (blob) => { blob.text().then((t) => { window.__csv = t; }); return o(blob); }; });
await page.click('#csv'); await wait(300);
const csvText = await page.evaluate(() => window.__csv);
const lines = (csvText || '').trim().split('\n');
check(lines.length === 91 && lines[0].startsWith('day,devices,new,') && lines.at(-1).startsWith(`${day(0)},5,2,`), 'CSV: a line per day of the period', lines.at(-1));
check(sent.every((x) => x.body?.op !== 'count'), 'the stats page itself is never counted');
await page.click('#nocount');
check(await page.evaluate(() => localStorage.getItem('bt.v1.nocount')) === '1', 'stats page: "Don\'t count this browser" sets the same switch');
await page.reload({ waitUntil: 'networkidle0' }); await wait(300);
check(await vis('#app'), 'next time: straight to the numbers');
await page.screenshot({ path: '/tmp/stats-page.png', fullPage: true });
await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]); await wait(200);
await page.screenshot({ path: '/tmp/stats-page-dark.png', fullPage: true });
await page.setViewport({ width: 390, height: 844 }); await wait(200);
check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'on a phone: nothing wider than the screen');
await page.screenshot({ path: '/tmp/stats-page-phone.png', fullPage: true });
statsAnswer = { status: 200, body: { months } };
await page.click('#reload'); await wait(400);
check(/upload the newest zip/.test(await txt('#c-feedback')) && /upload the newest zip/.test(await txt('#c-problems')), 'an older sync function (no feedback or errors): says to upload the new one');
statsAnswer = { status: 200, body: { months: {}, feedback: [], errors: [] } };
await page.click('#reload'); await wait(400);
check(/No errors and no mode running low/.test(await txt('#c-problems')) && /No feedback in the last 90 days/.test(await txt('#c-feedback')), 'nothing to show: says so');
await page.click('#forget'); await page.waitForNavigation({ waitUntil: 'networkidle0' }).catch(() => {}); await wait(200);
check(await vis('#login') && !(await page.evaluate(() => localStorage.getItem('bt.stats.key'))), 'Forget the key: asks again');
check(errors.length === errs0, 'stats page: no errors', errors.slice(errs0).join(' | '));
await ctx.close();

check(errors.length === 0, 'no page errors', errors.join(' | '));
await b.close();
console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
