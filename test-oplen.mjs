// Opening mode: exact game length (plies from move 1) with its own rating, and puzzle counts.
// Needs dist/ on :8765.   node test-oplen.mjs
import puppeteer from 'puppeteer-core';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage(); await page.setViewport({ width: 1280, height: 900 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && window.__bt.cur);
await page.click('[data-tab=opening]'); await wait(500);
const st0 = await page.evaluate(() => ({ ply: window.__bt.cur.p.ply, label: document.getElementById('op-plies-val').textContent, count: document.getElementById('op-count').textContent, track: document.getElementById('r-plies').textContent }));
check(st0.ply === 12 && /^12 plies/.test(st0.label) && /Opening · starting position · 12 plies/.test(st0.track), 'default: 12 plies, own rating track', JSON.stringify(st0));
const setPlies = (n) => page.$eval('#op-plies', (e, v) => { e.value = String(v); e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); }, n);
await setPlies(10); await wait(400);
const st = await page.evaluate(() => ({ ply: window.__bt.cur.p.ply, count: document.getElementById('op-count').textContent, track: document.getElementById('r-plies').textContent }));
check(st.ply === 10 && /puzzles? of this length/.test(st.count) && /10 plies/.test(st.track), 'a fresh puzzle of exactly 10 plies', JSON.stringify(st));
check(await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.settings')).opPlies) === 10, 'setting saved');
for (let i = 0; i < 4; i++) { await page.click('#btn-solution'); await wait(200); await page.click('#btn-next'); await wait(300); }
check(await page.evaluate(() => window.__bt.cur.p.ply) === 10, 'next puzzles have 10 plies too');
const atts = await page.evaluate(() => window.__bt.progress.attempts.map((a) => a.h));
check(atts.length >= 4 && atts.every((h) => h === 'o:board:10'), 'results go to the 10-ply opening rating', atts.join(' '));
await page.screenshot({ path: '/home/claude/shots/oplen.png' });
await page.click('[data-tab=stats]'); await wait(400);
const rows = await page.$$eval('#rtable tr', (r) => r.map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
check(rows.some((r) => /Opening · starting position · 10 plies/.test(r)), 'Stats lists the 10-ply opening rating', rows.join(' | '));
await page.screenshot({ path: '/home/claude/shots/oplen-stats.png', fullPage: true });
check(!errors.length, 'no page errors', errors.join(' | '));
await b.close();
console.log(failures ? `${failures} FAILED` : 'all game-length tests passed');
process.exit(failures ? 1 : 0);
