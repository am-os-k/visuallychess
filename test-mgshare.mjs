// Settings → Training → Middlegame share: the side (middlegame / endgame) is picked first, a side
// with no new puzzles left in the round lets the other side fill in, the pool count shows both sides.
// Needs dist/ on :8765.   node test-mgshare.mjs
import puppeteer from 'puppeteer-core';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage(); await page.setViewport({ width: 1280, height: 900 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
const ready = () => page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()), { timeout: 60000 });
await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' }); await ready();
await page.click('[data-tab=settings]'); await wait(300);
const share = (n = 400) => page.evaluate((n) => { let e = 0; for (let i = 0; i < n; i++) if (window.__bt.choose().p.eg) e++; return 1 - e / n; }, n);
const setMg = (v) => page.$eval('#set-mg', (e, v) => { e.value = String(v); e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); }, v);

check(await page.$eval('#set-mg', (e) => e.value) === '60' && await page.$eval('#set-mg-val', (e) => e.textContent) === '60% middlegame', 'default 60% middlegame');
let s = await share();
check(s > 0.5 && s < 0.7, 'about 60% middlegame picks', s.toFixed(2));
const pc = await page.$eval('#pool-count', (e) => e.textContent);
const P = await page.evaluate(() => { const P = window.__bt.pool(); const e = P.filter((p) => p.eg).length; return [P.length - e, e]; });
check(pc.includes(`${P[0].toLocaleString('en')} middlegame, ${P[1].toLocaleString('en')} endgame`), 'pool count shows both sides', pc);
await setMg(100); await wait(200);
check(await share() === 1, '100%: only middlegame');
await setMg(0); await wait(200);
check(await share() === 0, '0%: only endgame');
await setMg(80); await wait(200);
s = await share();
check(s > 0.7 && s < 0.9, '80%: about 80% middlegame', s.toFixed(2));
check(await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.settings')).mgShare) === 80, 'saved in settings');
// all middlegame puzzles of the bin played this round -> endgames fill in even at 100%
await setMg(100); await wait(200);
await page.evaluate(() => {
  const N = window.__bt.cur.N ?? 6;
  const mg = window.__bt.pool().filter((p) => !p.eg).map((p) => p.id);
  const prog = JSON.parse(localStorage.getItem('bt.v1.progress')) || JSON.parse(JSON.stringify(window.__bt.progress));
  let t = Date.now() - 900000;
  for (const id of mg) prog.attempts.push({ u: `m${t}`, id, h: N, ok: true, t: t++, d: 1, pr: 1500, prd: 80 });
  localStorage.setItem('bt.v1.progress', JSON.stringify(prog));
});
await page.reload({ waitUntil: 'networkidle0' }); await ready();
check(await share(200) === 0, '100% but no new middlegame puzzles left: endgames fill in');
check(errors.length === 0, 'no page errors', errors.join(' | '));
await b.close();
console.log(failures ? `${failures} failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
