// "Skip unusual openings" (Settings → Openings): Off / 0.5% / 1% (default) / 2% filters the opening
// puzzles by the share of their rarest move in the first 6 plies (p.bm). Needs dist/ on :8765.
//   node test-book.mjs
import puppeteer from 'puppeteer-core';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage(); await page.setViewport({ width: 1280, height: 900 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
// a returning browser (a first visit starts at 2 hidden plies and 5–6 ply openings: test-firstvisit),
// so the page starts with the usual defaults tested here
await page.evaluateOnNewDocument(() => { try { if (!localStorage.getItem('bt.v1.meta')) localStorage.setItem('bt.v1.meta', JSON.stringify({ device: { id: 'test', created: 1 }, backup: null, settingsAt: 0 })); } catch { /* */ } });
await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
// expected counts straight from the puzzle data
const exp = await page.evaluate(async () => {
  // opening puzzles live in the starter set (all of 2-10 plies) and the 11-20 ply pool's parts
  const ixUrl = [...performance.getEntriesByType('resource')].map((e) => e.name).find((n) => /puzzles\/index-[0-9a-f]+\.json/.test(n));
  const ix = await (await fetch(ixUrl)).json();
  const seen = new Set(), op = [];
  const i = 0, o = 1, ply = 2;   // [bookMin, openingOnly, ply] per row
  for (const name of [ix.starter.f, ...ix.pools.ol.parts.map((x) => x.f)]) {
    const d = await (await fetch(new URL(name, ixUrl))).json(), f = d.fields;
    const [id, bmI, ocI, plyI] = ['id', 'bookMin', 'openingOnly', 'ply'].map((k) => f.indexOf(k));
    for (const x of d.rows) if (x[ocI] > 0 && x[plyI] <= 20 && !seen.has(x[id])) { seen.add(x[id]); op.push([x[bmI], x[ocI], x[plyI]]); }
  }
  const at = (bar, n) => op.filter((x) => (!bar || x[i] == null || x[i] >= bar) && (!n || x[ply] === n)).length;
  return { all: at(0), b50: at(50), b100: at(100), b200: at(200), p12: [at(0, 12), at(50, 12), at(100, 12), at(200, 12)] };
});
console.log('expected', JSON.stringify(exp));
check(await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.settings') || '{}').bookMin ?? 100) === 100, 'default 1%');
await page.$eval('#vis-menu [data-go=opening]', (e) => e.click()); await wait(500);
const opCount = async () => Number((await page.$eval('#op-count', (e) => e.textContent)).match(/^[\d,]+/)[0].replace(/,/g, ''));
check(await opCount() === exp.p12[2], 'Opening tab, 12 plies, 1%', `${await opCount()} vs ${exp.p12[2]}`);
const bm = () => page.evaluate(() => window.__bt.cur.p.bm);
check((await bm()) >= 100, 'current opening puzzle has its rarest move at 1% or more', String(await bm()));
for (const [v, k, idx] of [[0, 'all', 0], [50, 'b50', 1], [200, 'b200', 3], [100, 'b100', 2]]) {
  await page.click('.tune[data-tune=train]'); await wait(300);   // Opening settings
  await page.click(`#set-book button[data-v="${v}"]`); await wait(300);
  const note = await page.$eval('#book-note', (e) => e.textContent);
  const pressed = await page.$eval(`#set-book button[data-v="${v}"]`, (e) => e.getAttribute('aria-pressed'));
  check(pressed === 'true' && note.includes(exp[k].toLocaleString('en-US')), `Settings ${v / 100}%: note shows ${exp[k]}`, note);
  if (v === 200) await page.screenshot({ path: '/home/claude/shots/book-settings.png' });
  await page.click('[data-tune-done=train]'); await wait(400);
  check(await opCount() === exp.p12[idx], `Opening tab count follows (${v / 100}%)`, `${await opCount()} vs ${exp.p12[idx]}`);
  const cur = await bm();
  check(!v || cur == null || cur >= v, `current puzzle passes the bar (${v})`, String(cur));
}
check(await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.settings')).bookMin) === 100, 'setting saved');
// tactics are not filtered by it
await page.click('[data-tab=train]'); await wait(400);
check(errors.length === 0, 'no page errors', errors.join(' | '));
await b.close();
console.log(failures ? `${failures} failure(s)` : 'all opening-filter tests passed');
process.exit(failures ? 1 : 0);
