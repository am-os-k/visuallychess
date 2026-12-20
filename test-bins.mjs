// Opening lengths (single lengths 5–20, White+Black pairs, custom range; the old warm-up results), Tactics range,
// "bin played through" popups with rounds, Stats sections, Maia time controls and clocks.
// Needs dist/ on :8765.   node test-bins.mjs
import puppeteer from 'puppeteer-core';
import { FEATURES } from './src/features.js';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage(); await page.setViewport({ width: 1280, height: 900 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const ready = () => page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()), { timeout: 60000 });
// a returning browser (a first visit starts at 2 hidden plies and 5–6 ply openings: test-firstvisit),
// so the page starts with the usual defaults tested here
await page.evaluateOnNewDocument(() => { try { if (!localStorage.getItem('bt.v1.meta')) localStorage.setItem('bt.v1.meta', JSON.stringify({ device: { id: 'test', created: 1 }, backup: null, settingsAt: 0 })); } catch { /* */ } });
await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' }); await ready();
const st = () => page.evaluate(() => ({ ply: window.__bt.cur.p.ply, track: window.__bt.cur.track, N: window.__bt.cur.N, h: window.__bt.cur.h,
  label: document.getElementById('op-plies-val').textContent, count: document.getElementById('op-count').textContent }));
const setStop = (i) => page.$eval('#op-plies', (e, v) => { e.value = String(v); e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); }, i);
// settings sit behind each section's icon since December 2026: click them as DOM elements
const tap = (sel) => page.$eval(sel, (e) => e.click());
const giveUp = async () => { await page.click('#btn-solution'); await wait(120); await page.click('#btn-next'); await wait(200); };

// --- Opening: default 12 plies; slider stops 5 … 20, each its own rating (no warm-up since 9 Dec 2026)
await page.$eval('#vis-menu [data-go=opening]', (e) => e.click()); await wait(500);
let s = await st();
check(s.ply === 12 && s.track === 'o:board:12' && /^12 plies/.test(s.label) && /of this length/.test(s.count) && /left in round 1/.test(s.count), 'default: 12 plies, own rating, round count', JSON.stringify(s));
check(await page.$eval('#op-plies', (e) => e.max) === '15', 'slider: 16 stops (5–20)');
for (const [i, n] of [[0, 5], [3, 8], [4, 9]]) {
  await setStop(i); await wait(300);
  s = await st();
  check(s.ply === n && s.track === `o:board:${n}` && new RegExp(`^${n} plies`).test(s.label) && /of this length/.test(s.count), `stop ${i}: ${n} plies, own rating`, JSON.stringify(s));
}
await giveUp();
check(await page.evaluate(() => window.__bt.progress.attempts.at(-1).h === 'o:board:9'), 'a 9-ply result counts for 9 plies');
// results from the old warm-up (5–8 plies together) go back to their own length
await page.evaluate(() => {
  const short = window.__bt.pool(undefined, null, false, [5, 6, 7, 8]).slice(0, 40).map((p) => p.id);
  const prog = JSON.parse(localStorage.getItem('bt.v1.progress'));
  let t = Date.now() - 50000;
  for (const id of short) prog.attempts.push({ u: `s${t}`, id, h: 'o:board:w', ok: true, t: t++, d: 1, pr: 1500, prd: 80 });
  prog.ratings['o:board:w'] = { r: 1600, rd: 100, vol: 0.06, n: 40, w: 40, best: null, hist: [] };
  localStorage.setItem('bt.v1.progress', JSON.stringify(prog));
});
await page.reload({ waitUntil: 'networkidle0' }); await ready();
const split = await page.evaluate(() => { const p = window.__bt.progress; return { w: p.attempts.filter((a) => a.h === 'o:board:w').length,
  lens: [...new Set(p.attempts.filter((a) => /^s/.test(a.u)).map((a) => a.h))].sort(), wRating: !!p.ratings['o:board:w'],
  ok: p.attempts.filter((a) => /^s/.test(a.u)).every((a) => a.h === `o:board:${window.__bt.pool(undefined, null, false, [5, 6, 7, 8]).find((x) => x.id === a.id)?.ply}`) }; });
check(split.w === 0 && !split.wRating && split.lens.length >= 2 && split.ok, 'old warm-up results moved to their own lengths', JSON.stringify(split));
check(await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.progress')).attempts.every((a) => a.h !== 'o:board:w')), '… and saved that way');
await page.$eval('#vis-menu [data-go=opening]', (e) => e.click()); await wait(400);
await setStop(7); await wait(300);   // 12 again

// --- Combine White and Black: 5–6 … 19–20, each puzzle rated on its own length
await tap('#op-pairs'); await wait(400);
check(await page.$eval('#op-plies', (e) => e.max) === '7', 'pairs: 8 stops (5–6 … 19–20)');
await setStop(3); await wait(400);   // 11–12
s = await st();
check(/^11–12 plies/.test(s.label), 'pairs label', s.label);
const pl = new Set();
for (let i = 0; i < 10; i++) { const x = await st(); pl.add(x.ply); check(x.track === `o:board:${x.ply}` && (x.ply === 11 || x.ply === 12), `pair puzzle ${i}: own-length rating`, JSON.stringify(x)); await giveUp(); }
check(pl.size === 2, 'pairs alternate between both lengths', [...pl].join(','));
await tap('#op-pairs'); await wait(300);
check(await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.settings')).opBin) === 11, 'back to single lengths: stays at 11');

// --- Custom range
await tap('#op-range'); await wait(300);
check(await page.$eval('#op-bin-pick', (e) => e.hidden) && !(await page.$eval('#op-range-pick', (e) => e.hidden)), 'range: slider replaced by from–to');
const dual = (pre, lo, hi) => page.evaluate((pre, lo, hi) => { for (const [k, v] of [['lo', lo], ['hi', hi]]) { const e = document.getElementById(`${pre}-${k}`); e.value = String(v); e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); } }, pre, lo, hi);
await dual('op', 11, 9); await wait(400);   // the dots may cross: still 9–11
check(await page.$eval('#op-range-val', (e) => e.textContent) === '9–11 plies', 'one slider, two dots: 9–11 plies');
const rl = new Set();
for (let i = 0; i < 10; i++) { const x = await st(); rl.add(x.ply); check(x.ply >= 9 && x.ply <= 11 && x.track === `o:board:${x.ply}`, `range puzzle ${i}`, JSON.stringify(x)); await giveUp(); }
check(rl.size >= 2, 'range uses several lengths', [...rl].join(','));
check(/from 9 to 11 plies/.test((await st()).count), 'range count text');
await tap('#op-range'); await wait(300);

// --- Tactics range
await page.click('[data-tab=train]'); await wait(300);
await tap('#set-trange'); await wait(200);
await dual('t', 5, 3); await wait(300);
check(await page.$eval('#t-range-val', (e) => e.textContent) === '3–5', 'tactics range slider: 3–5');
await page.click('[data-tab=train]'); await wait(500);
const tn = new Set();
for (let i = 0; i < 12; i++) { const x = await st(); tn.add(x.N); check(x.N >= 3 && x.N <= 5 && x.track === x.N && x.h === x.N, `tactics range puzzle ${i}`, JSON.stringify(x)); await giveUp(); }
check(tn.size >= 2, 'tactics range uses several numbers of hidden plies', [...tn].join(','));
await tap('#set-trange'); await wait(200);

// --- Rounds: the 5-ply bin played through (all but two marked as played), then a second round
await page.$eval('#vis-menu [data-go=opening]', (e) => e.click()); await wait(300);
await setStop(0); await wait(400);
async function markAllBut(k, since) {
  await page.evaluate((k, since) => {
    const ids = window.__bt.pool().map((p) => p.id);
    const prog = JSON.parse(localStorage.getItem('bt.v1.progress'));
    const done = new Set(prog.attempts.filter((a) => a.h === 'o:board:5' && a.t > since).map((a) => a.id));
    let t = since ? since + 1 : Date.now() - 100000;
    const left = ids.filter((id) => !done.has(id));
    for (const id of left.slice(k)) prog.attempts.push({ u: `x${t}-${id}`, id, h: 'o:board:5', ok: Math.random() < 0.7, t: t++, d: 1, pr: 1500, prd: 80 });
    localStorage.setItem('bt.v1.progress', JSON.stringify(prog));
  }, k, since);
  await page.reload({ waitUntil: 'networkidle0' }); await ready();
  await page.$eval('#vis-menu [data-go=opening]', (e) => e.click()); await wait(400);
}
await markAllBut(2, 0);
check(/2 left in round 1/.test((await st()).count), 'two left in round 1', (await st()).count);
await giveUp();
check(await page.$eval('#round-pop', (e) => e.hidden), 'no popup with one left');
await page.click('#btn-solution'); await wait(300);
const pop1 = await page.evaluate(() => ({ hidden: document.getElementById('round-pop').hidden, title: document.getElementById('round-pop-title').textContent, text: document.getElementById('round-pop-text').textContent, go: document.getElementById('round-pop-go').textContent }));
check(!pop1.hidden && pop1.title === 'Bin complete!' && /starts over in a new random order/.test(pop1.text) && /compares/.test(pop1.text) && pop1.go === 'Start round 2', 'popup after the 5-ply bin is played through', JSON.stringify(pop1));
await page.screenshot({ path: '/home/claude/shots/round1.png' });
const r1 = await page.evaluate(() => window.__bt.progress.rounds.at(-1));
check(r1 && r1.h === 'o:board:5' && r1.size > 5, 'round saved', JSON.stringify(r1));
await page.click('#round-pop-go'); await wait(400);
s = await st();
check(/left in round 2/.test(s.count), 'round 2 started', s.count);
await page.click('#btn-solution'); await wait(200);
check(await page.evaluate(() => window.__bt.progress.attempts.at(-1).d != null), 'a replayed puzzle counts again in round 2');
await page.click('#btn-next'); await wait(200);
await markAllBut(1, r1.t);
await page.click('#btn-solution'); await wait(300);
const pop2 = await page.evaluate(() => ({ title: document.getElementById('round-pop-title').textContent, text: document.getElementById('round-pop-text').textContent }));
check(pop2.title === 'Round 2 complete!' && /round 1 ended at \d+/.test(pop2.text) && /round 2 at \d+/.test(pop2.text), 'second popup compares the rounds', JSON.stringify(pop2));
await page.click('#round-pop-x'); await wait(200);
// pairs and ranges never get a popup: no binTrack
check(await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('bt.v1.settings')); return s.opBin === 5; }), 'settings kept');

// --- Stats: three sections; view switch starts on the most used view of the last 3 days
await page.evaluate(() => {
  const prog = JSON.parse(localStorage.getItem('bt.v1.progress'));
  let t = Date.now() - 5000;
  for (let i = 0; i < 600; i++) prog.attempts.push({ u: `e${t}`, id: `E${i}`, h: 'o:empty:12', ok: i % 2 === 0, t: t++, d: 1, pr: 1500, prd: 80 });
  localStorage.setItem('bt.v1.progress', JSON.stringify(prog));
});
await page.reload({ waitUntil: 'networkidle0' }); await ready();
await page.click('[data-tab=stats]'); await wait(500);
const sv = await page.evaluate(() => ({ op: document.querySelector('#st-op-view [aria-pressed=true]')?.dataset.v, pl: document.querySelector('#st-pl-view [aria-pressed=true]')?.dataset.v,
  tRows: document.querySelectorAll('#rt-t tr').length, oRows: [...document.querySelectorAll('#rt-o tr')].map((r) => r.cells[0].textContent) }));
check(sv.op === 'empty', 'Openings view starts on the most used view (empty board)', JSON.stringify(sv));
check(sv.tRows >= 3, 'Tactics table lists the hidden plies played');
await page.click('#st-op-view [data-v=board]'); await wait(300);
const ob = await page.evaluate(() => ({ rows: [...document.querySelectorAll('#rt-o tr')].map((r) => r.cells[0].textContent), legend: [...document.querySelectorAll('#legend-o span')].map((x) => [x.textContent, x.querySelector('i').style.background]) }));
check(ob.rows[0] === '5 plies' && ob.rows.some((r) => r === '12 plies') && !ob.rows.some((r) => /Warm-up/.test(r)), 'board view: lengths from 5 up, no warm-up', ob.rows.join(' | '));
const hue = (c) => Number((/hsl\((\d+)/.exec(c) || /rgb/.exec(c)) ? c : 0);
check(ob.legend.length >= 3 && ob.legend.every(([, c]) => /rgb|hsl/.test(c)), 'legend colours', JSON.stringify(ob.legend.slice(0, 4)));
await page.screenshot({ path: '/home/claude/shots/stats.png', fullPage: true });

// --- Maia: time-control tiles, clocks, rating per time control, flag (parked since December 2026:
// then only the single untimed blindfold rating in Stats)
if (!FEATURES.maiaClock) {
  await page.click('[data-tab=games]'); await wait(300);
  check(!(await page.$eval('#pl-tc', (e) => !!e.offsetHeight)), 'no time-control tiles');
  await page.click('[data-tab=stats]'); await wait(400);
  // since the four modes (December 2026): one row per mode played (or the chosen one), no view switch
  const m = await page.evaluate(() => ({ head: document.getElementById('rt-m-h').textContent, rows: [...document.querySelectorAll('#rt-m tr')].map((r) => r.cells.length), sw: document.getElementById('st-pl-view').offsetHeight }));
  check(m.head === 'Mode' && m.rows.length >= 1 && m.rows.every((n) => n === 5) && !m.sw, 'Stats: Maia ratings per mode, no view switch', JSON.stringify(m));
  check(errors.length === 0, 'no page errors', errors.join(' | '));
  await b.close();
  console.log(failures ? `${failures} failure(s)` : 'all bin / round / stats tests passed');
  process.exit(failures ? 1 : 0);
}
await page.click('[data-tab=games]'); await wait(300);
const tiles = await page.$$eval('#pl-tc button', (bs) => bs.map((x) => x.textContent));
check(tiles.length === 12 && tiles[0] === '1+0Bullet' && tiles[11] === 'Untimed', 'twelve tiles, untimed last', tiles.join(' '));
await page.click('#pl-tc [data-v="1+0"]'); await page.click('#pl-color [data-v=white]'); await page.click('#pl-view [data-v=board]'); await page.click('#pl-mode [data-v=rated]');
check(/with board · 1\+0/.test(await page.$eval('#pl-track', (e) => e.textContent)), 'rating label names the time control');
await page.click('#pl-new');
await page.waitForFunction(() => window.__bt.pl && !window.__bt.pl.done, { timeout: 120000 });
check(!(await page.$eval('#pl-clock-me', (e) => e.hidden)) && (await page.$eval('#pl-clock-me', (e) => e.textContent)) === '1:00', 'clocks shown at 1:00');
for (let i = 0; i < 2; i++) {
  await page.waitForFunction((n) => window.__bt.pl.san.length === n && !window.__bt.pl.thinking, { timeout: 30000 }, 2 * i);
  const mv = await page.evaluate(() => window.__bt.pl.ch.moves()[0]);
  await page.type('#pl-move', mv); await page.keyboard.press('Enter');
}
await page.waitForFunction(() => window.__bt.pl.san.length === 4 && !window.__bt.pl.thinking, { timeout: 30000 });
await wait(1200);
const clk = await page.evaluate(() => ({ me: document.getElementById('pl-clock-me').textContent, running: document.getElementById('pl-clock-me').classList.contains('running'), them: document.getElementById('pl-clock-them').textContent }));
check(clk.running && clk.me < '1:00' && clk.me.startsWith('0:5'), 'my clock runs after both first moves', JSON.stringify(clk));
await page.evaluate(() => { window.__bt.pl.clock.me = 300; });
await page.waitForFunction(() => window.__bt.pl.done, { timeout: 5000 });
const last = await page.evaluate(() => ({ g: window.__bt.progress.maia.games.at(-1), k: Object.keys(window.__bt.progress.maia) }));
check(last.g.reason === 'Out of time' && last.g.score === 0 && last.g.tc === '1+0' && last.g.rated, 'flag: loss on time, saved with its time control', JSON.stringify(last.g).slice(0, 160));
check(last.k.includes('board:1+0'), 'own rating for 1+0', last.k.join(','));
check(await page.evaluate(() => window.__bt.progress.maia['board:1+0'].r < 1500 && window.__bt.progress.maia.board.r === 1500), 'untimed board rating unchanged');
check(/TimeControl "60\+0"/.test(await page.evaluate(() => window.__bt.pl.pgn)), 'PGN has the time control');
await page.screenshot({ path: '/home/claude/shots/maia-clock.png' });
await page.click('[data-tab=stats]'); await wait(400);
await page.click('#st-pl-view [data-v=board]'); await wait(300);
const mrows = await page.$$eval('#rt-m tr', (r) => r.map((x) => x.cells[0].textContent));
check(mrows.some((r) => /^1\+0/.test(r)), 'Stats lists the 1+0 rating', mrows.join(' | '));
check(errors.length === 0, 'no page errors', errors.join(' | '));
await b.close();
console.log(failures ? `${failures} failure(s)` : 'all bin / round / stats / clock tests passed');
process.exit(failures ? 1 : 0);
