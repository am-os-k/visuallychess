// Blind tactics → Blind storm and Blind streak (src/runs.js): Lichess's curves, puzzles with at least two
// moves of yours, the pieces hidden after your first move, 3 lives (a mistake shows the right move and goes on, the third ends a run; missed puzzles open from the result), the storm's 3:00
// clock and single colour, the streak's one skip and its survival of a reload, runs saved
// (progress.pzruns) and merged, high scores in Stats; the Visualisation, Blind tactics and More drop-downs
// (hover with a mouse, a click on Visualisation / Blind tactics opens its first page, a click on More only
// its menu; a tap opens a menu; short tab names on phones). Computer and
// phone sizes. Screenshots go to /tmp/runs-*.png.
// Needs dist/ served on :8765.   node test-runs.mjs
import puppeteer from 'puppeteer-core';
import { readFileSync, readdirSync } from 'node:fs';
import { mergeProgress, normaliseProgress, runStats, progressSince, counts } from './src/progress-model.js';
import { CURVES, band, pickRun, eligible } from './src/runs.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };

// ---------------------------------------------------------------- model ---
const a = normaliseProgress({ pzruns: [{ u: 'r1', t: 10, m: 'storm', s: 12, end: 'mistake' }, { u: 'r2', t: 11, m: 'streak', s: 5, end: 'mistake' }] });
const b2 = normaliseProgress({ pzruns: [{ u: 'r3', t: 20, m: 'storm', s: 19, end: 'time' }, { u: 'r1', t: 10, m: 'storm', s: 12, end: 'mistake' }] });
const m = mergeProgress(a, b2), m2 = mergeProgress(b2, a);
check(m.pzruns.length === 3 && JSON.stringify(m.pzruns) === JSON.stringify(m2.pzruns), 'storm/streak runs merge as a union, in any order');
const st = runStats(m, 'storm', 30);
check(st.best === 19 && st.n === 2 && st.week === 19 && Math.abs(st.avg - 15.5) < 1e-9, 'storm high score, best this week, average, runs', JSON.stringify(st));
check(runStats(m, 'storm', 30 + 8 * 864e5).week === null, 'nothing this week after 8 days');
check(runStats(normaliseProgress({}), 'streak') === null, 'no runs, no high score');
check(mergeProgress(m, normaliseProgress({ clearedAt: 15 })).pzruns.length === 1, 'a reset clears older runs');
check(progressSince(m, 15).pzruns.length === 1 && counts(m).pzruns === 3, 'sync sends new runs; backups count them');

// ---------------------------------------------------------------- curves ---
check(CURVES.storm.reduce((s, [, n]) => s + n, 0) === 137 && CURVES.streak.reduce((s, [, n]) => s + n, 0) === 149, 'Lichess curves: 137 storm, 149 streak puzzles');
check(String(band(1050)) === '1000,1100' && String(band(1900)) === '1830,2000' && String(band(2799)) === '2650,2800', 'rating bands around the targets', `${band(1050)} ${band(1900)} ${band(2799)}`);
// their own pool (br, December 2026): the parts of the puzzle index (lean rows, read by field name)
const index = JSON.parse(readFileSync(`dist/puzzles/${readdirSync('dist/puzzles').find((f) => /^index-.*\.json$/.test(f))}`, 'utf8'));
const rowsOf = (f) => { const d = JSON.parse(readFileSync(`dist/puzzles/${f}`, 'utf8')); const F = Object.fromEntries(d.fields.map((n, i) => [n, i])); return d.rows.map((r) => ({ r, F })); };
const pz = (index.pools.br?.parts || []).flatMap((x) => rowsOf(x.f)).map(({ r, F }) => ({ id: r[F.id], ss: r[F.solution], hlen: r[F.hidden] ? 1 : 0, st: '', rating: r[F.rating], color: r[F.color] === 'w' ? 'white' : 'black' }));
const pool = pz.filter(eligible);
check(pool.length === pz.length && pool.length >= 40000 && pool.every((p) => p.ss.split(' ').length >= 3), 'pool: its own, only puzzles with at least two moves of yours', String(pool.length));
const own = (p) => (p.ss.split(' ').length + 1) / 2, cap = (r) => (r < 1100 ? 2 : r < 1270 ? 3 : r < 2100 ? 4 : 5);
check(pool.every((p) => own(p) <= cap(p.rating) && p.rating >= 1000 && p.rating < 2800), 'longest puzzle per rating: 2 moves below 1100, 3 below 1270, 4 below 2100, then 5');
check(pool.filter((p) => p.rating < 1100).length >= 5000 && pool.some((p) => p.rating >= 1270 && own(p) === 4) && pool.some((p) => p.rating >= 2100 && own(p) === 5), 'most of them low (1000–1100 the most), 4- and 5-move puzzles higher up');
const mainIds = new Set([index.starter.f, ...['vs', 'vl', 'os', 'ol'].flatMap((q) => index.pools[q].parts.map((x) => x.f))].flatMap((f) => rowsOf(f).map(({ r }) => r[0])));
check(!pool.some((p) => mainIds.has(p.id)), 'none of them in Visualisation tactics or Opening');
for (const mode of ['storm', 'streak']) {
  const run = pickRun(pool, mode, { color: mode === 'storm' ? 'black' : null });
  const n = CURVES[mode].reduce((s, [, k]) => s + k, 0);
  check(run.length === n && new Set(run.map((p) => p.id)).size === n, `${mode}: a full run of distinct puzzles`, String(run.length));
  check(run.every((p, i) => !i || run[i - 1].rating <= p.rating), `${mode}: easiest first`);
  check(run[0].rating >= 1000 && run[n - 1].rating <= (mode === 'storm' ? 2500 : 2800), `${mode}: ratings ${run[0].rating}–${run[n - 1].rating}`);
  if (mode === 'storm') check(run.every((p) => p.color === 'black'), 'storm: one colour for the whole run');
}
const firstBand = pool.filter((p) => p.rating >= 1000 && p.rating <= 1100).map((p) => p.id);
const avoid = new Set(firstBand.slice(0, firstBand.length - 3));
const fr = pickRun(pool, 'storm', { fresh: (p) => !avoid.has(p.id) });
check(fr.slice(0, 7).filter((p) => !avoid.has(p.id)).length === 3, 'fresh puzzles first, played ones only to fill up');
check(fr.low && !pickRun(pool, 'storm', {}).low, 'a step short of fresh puzzles asks for more (out.low), a full pool does not');

// ------------------------------------------------------------------ app ---
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const errors = [];
async function open(vp, ctx0 = null) {
  const ctx = ctx0 || await b.createBrowserContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewport(vp);
  await page.evaluateOnNewDocument(() => { try { if (!localStorage.getItem('bt.v1.tab')) localStorage.setItem('bt.v1.tab', 'home'); } catch { /* */ } });
  await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__bt && window.__bt.runs && (window.__bt.cur || void window.__bt.puzzles()), { timeout: 60e3 });
  return page;
}
const vis = (page, sel) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; }).catch(() => false);
const S = (page) => page.evaluate(() => window.__bt.runs.state);
const ready = (page) => page.waitForFunction(() => { const s = window.__bt.runs.state; return s.puzzle && s.puzzle.ready && !s.puzzle.busy && !s.puzzle.done; }, { timeout: 5000 });
async function type(page, san) { await page.$eval('#rn-move', (e) => { e.value = ''; }); await page.type('#rn-move', san); await page.keyboard.press('Enter'); }
// the right move now, from the solution (SAN of the puzzle's file)
const right = async (page) => { const s = await S(page); return s.puzzle.solution[s.puzzle.step]; };
async function solveOne(page) {
  const i0 = (await S(page)).i;
  for (let k = 0; k < 20; k++) {
    await ready(page).catch(() => {});
    const s = await S(page);
    if (s.i !== i0 || s.over) break;
    await type(page, await right(page));
    await wait(30);
  }
  await page.waitForFunction((i) => window.__bt.runs.state.i > i || window.__bt.runs.state.over, {}, i0);
}

// --- computer: the Visualisation and Blind tactics drop-downs ---
let page = await open({ width: 1280, height: 860 });
const tabs = await page.$$eval('.tabs button', (bs) => bs.map((x) => x.dataset.tab));
check(tabs.join() === 'home,train,blind,endgames,games,memo,drills,stats,settings', 'tabs: Home, Visualisation, Blind tactics, Endgame, Games, Memorisation, Drills, Stats, Settings', tabs.join());
const labels = await page.$$eval('.tabs button:not(.icon)', (bs) => bs.map((x) => x.innerText.trim()));
check(labels.join() === 'Visualisation,Blind tactics,Endgame,Games,Memorisation,Drills', 'computer: full tab names', labels.join());
const box = async (sel) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
let p0 = await box('#vis-btn');
await page.mouse.move(p0.x, p0.y);
await wait(60);
check(await vis(page, '#vis-menu') && !(await vis(page, '#blind-menu')), 'mouse over Visualisation: its menu opens');
let items = await page.$$eval('#vis-menu [role=menuitem]', (bs) => bs.map((x) => `${x.textContent}:${x.dataset.go}`));
check(items.join() === 'Visualisation tactics:train,Opening visualisation:opening', 'menu: Visualisation tactics, Opening visualisation', items.join());
await page.screenshot({ path: '/tmp/runs-menu-vis.png' });
p0 = await box('#blind-btn');
await page.mouse.move(p0.x, p0.y);
await wait(60);
check(await vis(page, '#blind-menu') && !(await vis(page, '#vis-menu')), 'mouse over Blind tactics: its menu opens (and only it)');
items = await page.$$eval('#blind-menu [role=menuitem]', (bs) => bs.map((x) => `${x.textContent}:${x.dataset.go}`));
check(items.join() === 'Blind tactics:blind,Blind storm:storm,Blind streak:streak', 'menu: Blind tactics, Blind storm, Blind streak', items.join());
await page.screenshot({ path: '/tmp/runs-menu.png' });
await page.mouse.move(640, 600);
await wait(400);
check(!(await vis(page, '#blind-menu')), 'mouse away: the menu closes');
await page.click('#vis-btn');
await wait(80);
check(await page.evaluate(() => window.__bt.tab) === 'train', 'a click on Visualisation opens Visualisation tactics');
const marked = () => page.$$eval('.tabs [aria-selected=true]', (bs) => bs.map((x) => x.dataset.tab).join());
check(await marked() === 'train', 'Visualisation is marked', await marked());
await page.click('#blind-btn');
await wait(80);
check(await page.evaluate(() => window.__bt.tab) === 'blind' && await marked() === 'blind', 'a click on Blind tactics opens Blind tactics, its tab marked');
p0 = await box('#vis-btn');
await page.mouse.move(p0.x, p0.y); await wait(60);
await page.click('#vis-menu [data-go="opening"]'); await wait(150);
check(await page.evaluate(() => window.__bt.tab) === 'opening' && await marked() === 'train', 'Opening visualisation from the menu: the Visualisation tab stays marked');
await page.mouse.move(640, 600); await wait(400);
p0 = await box('#vis-btn');
await page.mouse.move(p0.x, p0.y); await wait(60);
check(await page.$$eval('#vis-menu [aria-current=true]', (bs) => bs.map((x) => x.dataset.go).join()) === 'opening', 'the menu marks the open page');
await page.mouse.move(640, 600); await wait(400);
p0 = await box('#more-btn');
await page.mouse.move(p0.x, p0.y);
await wait(60);
check(await vis(page, '#more-menu') && !(await vis(page, '#blind-menu')) && !(await vis(page, '#vis-menu')), 'mouse over More: its menu opens (and only it)');
await page.click('#more-btn');
await wait(80);
check(await vis(page, '#more-menu') && await page.evaluate(() => window.__bt.tab) === 'opening', 'a click on More changes nothing: the menu stays open');
await page.mouse.move(640, 600); await wait(400);
await page.focus('#blind-btn'); await page.keyboard.press('Enter'); await wait(60);
check(await vis(page, '#blind-menu'), 'keyboard: Enter on Blind tactics opens its menu');
await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
await wait(150);
check(await page.evaluate(() => window.__bt.tab) === 'storm' && await marked() === 'blind', 'arrow keys + Enter open Blind storm, Blind tactics marked');

// --- Blind storm ---
await page.waitForFunction(() => window.__bt.runs.state.puzzle?.ready);
let s = await S(page);
check(await vis(page, '#rn-board') && await vis(page, '#rn-move') && !(await vis(page, '#board')), 'storm: its own board and move box');
check(s.n === 137 && s.colors.length === 1 && !s.started && !s.blind, 'storm: 137 puzzles of one colour, pieces shown before the first move', JSON.stringify({ n: s.n, c: s.colors }));
check(await page.$eval('#rn-time', (e) => e.textContent) === '3:00' && await vis(page, '#rn-desc'), 'storm: 3:00 and the rules before the first move');
check(await page.$eval('#rn-hs', (e) => e.textContent) === 'No high score yet', 'no high score yet');
await page.screenshot({ path: '/tmp/runs-storm-start.png' });
await type(page, await right(page));
await wait(60);
s = await S(page);
check(s.started && s.end > Date.now() + 170e3 && s.blind, 'first move: the clock runs and the pieces are hidden', JSON.stringify({ started: s.started, blind: s.blind }));
check(!(await vis(page, '#rn-desc')) && await vis(page, '#rn-stop'), 'the rules go, Stop appears');
const pcs = await page.$$eval('#rn-board piece', (ps) => ps.filter((p) => getComputedStyle(p).opacity !== '0').length);
check(pcs === 0, 'no piece can be seen', String(pcs));
if (s.puzzle && !s.puzzle.done && s.i === 0) {
  await ready(page);
  await wait(100);
  const arrows = await page.$$eval('#rn-board svg.cg-shapes line', (ls) => ls.length);
  check(arrows === 1, 'an arrow for the opponent\'s reply', String(arrows));
  await page.screenshot({ path: '/tmp/runs-storm-blind.png' });
}
await solveOne(page);
s = await S(page);
check(s.score === 1 && s.i === 1 && !s.blind && !s.over, 'puzzle solved: score 1, the next puzzle with its pieces', JSON.stringify({ score: s.score, i: s.i, blind: s.blind }));
await solveOne(page);
check((await S(page)).score === 2, 'second puzzle solved');
// 3 lives: a wrong move costs one, shows the right move and goes on; the third ends the run
const wrong = async () => (await right(page)).startsWith('Ka1') ? 'Kh8' : 'Ka1';   // impossible = a mistake (as in Tactics)
check((await page.$$eval('#rn-lives svg:not(.lost)', (is) => is.length)) === 3, 'storm: 3 lives');
for (let n = 1; n <= 2; n++) {
  await ready(page);
  const i0 = (await S(page)).i;
  await type(page, await wrong());
  await wait(100);
  s = await S(page);
  check(!s.over && s.lives === 3 - n && s.i === i0 + 1 && !s.blind && s.puzzle.done, `mistake ${n}: a life gone, the run goes on, pieces back`, JSON.stringify({ over: s.over, lives: s.lives, i: s.i }));
  check((await page.$eval('#rn-fb', (e) => e.textContent)).includes(`${3 - n} ${n === 2 ? 'life' : 'lives'} left`)
    && await page.$$eval('#rn-lives svg.lost', (is) => is.length) === n, `mistake ${n}: says so, a knight greyed out`);
  check(await page.$$eval('#rn-board svg.cg-shapes line', (ls) => ls.length) === 1, `mistake ${n}: the right move as an arrow`);
  if (n === 1) await page.screenshot({ path: '/tmp/runs-storm-miss.png' });
  await page.waitForFunction((i) => { const t = window.__bt.runs.state; return t.puzzle && !t.puzzle.done && t.puzzle.ready && t.i === i; }, { timeout: 4000 }, i0 + 1);
}
await type(page, await wrong());
await wait(150);
s = await S(page);
check(s.over && s.over.why === 'mistake' && s.over.counted && !s.blind && s.lives === 0, 'the third mistake ends the storm; pieces back', JSON.stringify(s.over));
check(await vis(page, '#rn-result') && await page.$eval('#rn-res-score', (e) => e.textContent) === '2', 'result: 2 puzzles solved');
check((await page.$eval('#rn-res-note', (e) => e.textContent)).includes('first high score'), 'result: first high score');
check(await page.$$eval('#rn-list a', (as) => as.length) === 5 && await vis(page, '#rn-an'), 'the puzzles of the run, and the failed one to step through');
check(await page.$$eval('#rn-list a.bad.on', (as) => as.length) === 1 && (await page.$eval('#rn-res-why', (e) => e.textContent)).includes('another puzzle you missed'), 'the last miss is shown; the others can be picked');
await wait(100);
check(await page.$$eval('#rn-board svg.cg-shapes line', (ls) => ls.length) === 1 && await page.$$eval('#rn-board piece', (ps) => ps.length) > 2, 'the failed puzzle with its pieces and a green arrow for the right move');
await page.screenshot({ path: '/tmp/runs-storm-over.png' });
// a missed puzzle from the list, on the board here
const firstMiss = await page.evaluate(() => window.__bt.runs.state.over && document.querySelector('#rn-list a.bad').dataset.i);
await page.click('#rn-list a.bad');
await wait(150);
check(await page.$eval('#rn-list a.bad', (a) => a.classList.contains('on')) && firstMiss === '2'
  && await page.$$eval('#rn-board svg.cg-shapes line', (ls) => ls.length) === 1 && await vis(page, '#rn-an')
  && page.url().startsWith('http://localhost'), 'a red ✗ opens that puzzle here, with its right move');
let prog = await page.evaluate(() => window.__bt.progress.pzruns);
check(prog?.length === 1 && prog[0].m === 'storm' && prog[0].s === 2 && prog[0].end === 'mistake' && prog[0].x === 3, 'the run is saved', JSON.stringify(prog));
check(await page.$eval('#rn-hs', (e) => e.textContent) === 'High score 2', 'high score in the strip');
// time out
await page.click('#rn-again');
await page.waitForFunction(() => window.__bt.runs.state.puzzle?.ready && !window.__bt.runs.state.over);
await type(page, await right(page));
await page.evaluate(() => { window.__realNow ||= Date.now.bind(Date); Date.now = () => window.__realNow() + 181e3; });
await wait(300);
await page.evaluate(() => { Date.now = window.__realNow; });
s = await S(page);
check(s.over?.why === 'time' && s.over.counted, 'storm: time\'s up after 3:00', JSON.stringify(s.over));
check(await page.$eval('#rn-res-title', (e) => e.textContent) === 'Time\'s up', 'result says time\'s up');
// leaving a storm stops it, not counted
await page.click('#rn-again');
await page.waitForFunction(() => window.__bt.runs.state.puzzle?.ready && !window.__bt.runs.state.over);
await type(page, await right(page));
await wait(50);
await page.evaluate(() => window.__bt.showTab('train'));
await page.evaluate(() => window.__bt.showTab('storm'));
await page.waitForFunction(() => window.__bt.runs.state.puzzle?.ready);
s = await S(page);
prog = await page.evaluate(() => window.__bt.progress.pzruns);
check(!s.started && prog.length === 2, 'leaving a storm stops it (not counted); a new one waits', String(prog.length));
// Stats
await page.evaluate(() => window.__bt.showTab('stats'));
const rows = await page.$$eval('#rn-stats tr', (tr) => tr.map((r) => [...r.cells].map((c) => c.textContent).join('|')));
check(rows[0] === 'Blind streak|—|—|—|0' && rows[1].startsWith('Blind storm|2|2|'), 'Stats: high scores per mode', rows.join(' / '));
check((await page.$eval('#st-sum-list', (e) => e.textContent)).includes('Blind storm 2'), 'Stats overview: storm high score');

// --- Blind streak ---
await page.evaluate(() => window.__bt.showTab('streak'));
await page.waitForFunction(() => window.__bt.runs.state.mode === 'streak' && window.__bt.runs.state.puzzle?.ready);
s = await S(page);
check(s.n === 149 && s.ratings.every((r, i) => !i || s.ratings[i - 1] <= r) && s.skip === 1, 'streak: 149 puzzles, easiest first, one skip', JSON.stringify({ n: s.n, first: s.ratings[0], last: s.ratings[148] }));
check(!(await vis(page, '#rn-clockbox')) && await vis(page, '#rn-skip'), 'streak: no clock, a skip button');
await page.screenshot({ path: '/tmp/runs-streak.png' });
await page.click('#rn-skip');
await wait(50);
s = await S(page);
check(s.skip === 0 && s.blind && s.puzzle.step >= 1, 'skip plays the move for you, once; pieces hidden', JSON.stringify({ skip: s.skip, step: s.puzzle.step }));
check(await page.$eval('#rn-skip', (e) => e.disabled), 'skip used up');
await solveOne(page);
await page.waitForFunction(() => window.__bt.runs.state.puzzle?.ready && window.__bt.runs.state.i === 1);
await solveOne(page);
s = await S(page);
check(s.score === 2 && !s.over, 'streak: 2 solved');
// a mistake costs a life; the streak goes on
await ready(page);
await type(page, (await right(page)).startsWith('Ka1') ? 'Kh8' : 'Ka1');
await wait(100);
s = await S(page);
check(!s.over && s.lives === 2 && s.i === 3 && s.waiting, 'streak: a mistake costs a life, then waits', JSON.stringify({ lives: s.lives, i: s.i, waiting: s.waiting }));
await wait(1800);
s = await S(page);
check(s.waiting && s.puzzle.done && await vis(page, '#rn-next') && !(await vis(page, '#rn-skip')), 'streak: no timer, a Next puzzle button instead (skip hidden meanwhile)');
await page.click('#rn-next');
await page.waitForFunction(() => { const t = window.__bt.runs.state; return t.i === 3 && t.puzzle?.ready && !t.puzzle.done && !t.waiting; }, { timeout: 5000 });
check(!(await vis(page, '#rn-next')), 'Next puzzle: the next puzzle, the button gone');
// a reload keeps the streak
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt?.runs?.state?.puzzle?.ready, { timeout: 60e3 });
s = await S(page);
check(await page.evaluate(() => window.__bt.tab) === 'streak' && s.mode === 'streak' && s.score === 2 && s.i === 3 && s.skip === 0 && s.lives === 2, 'a reload keeps the streak (and its lives)', JSON.stringify({ i: s.i, score: s.score, lives: s.lives }));
await page.click('#rn-stop');
await wait(100);
s = await S(page);
prog = await page.evaluate(() => window.__bt.progress.pzruns.filter((x) => x.m === 'streak'));
check(s.over?.why === 'stop' && prog.length === 1 && prog[0].s === 2, 'End streak: the score counts', JSON.stringify(prog));
check(await page.evaluate(() => localStorage.getItem('bt.v1.streak')) === null, 'an ended streak is forgotten');
// the buttons come before the keypad (phones see them without scrolling)
check(await page.evaluate(() => ['rn-keypad', 'keypad'].every((id) => {
  const k = document.getElementById(id), acts = k.parentElement.querySelector('.actions');
  return acts && (acts.compareDocumentPosition(k) & Node.DOCUMENT_POSITION_FOLLOWING);
})), 'storm/streak and puzzle buttons sit above the keypad');
await page.close();

// --- phone ---
const ctx = await b.createBrowserContext();
page = await open({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, ctx);
const plabels = await page.$$eval('.tabs button:not(.icon)', (bs) => bs.filter((x) => x.offsetWidth).map((x) => x.innerText.trim()));
check(plabels.join() === 'Visualise,Blind,Endgame,Games,More', 'phone: short tab names', plabels.join());
check(await page.evaluate(() => { const t = document.querySelector('.tabs'), top = document.querySelector('.top');
  return t.scrollWidth <= t.clientWidth && top.scrollWidth <= top.clientWidth
    && [...t.querySelectorAll('button')].every((b) => b.getBoundingClientRect().height < 50); }), 'phone: the tabs fit on one line');
await page.tap('#blind-btn');
await wait(80);
check(await vis(page, '#blind-menu') && await page.evaluate(() => window.__bt.tab) === 'home', 'phone: a tap on Blind tactics opens its menu');
await page.tap('#blind-btn');
await wait(80);
check(!(await vis(page, '#blind-menu')), 'phone: a second tap closes it');
await page.tap('#vis-btn'); await wait(80);
check(await vis(page, '#vis-menu') && !(await vis(page, '#blind-menu')), 'phone: a tap on Visualisation opens its menu');
await page.tap('#blind-btn'); await wait(80);
check(await vis(page, '#blind-menu') && !(await vis(page, '#vis-menu')), 'phone: a tap on Blind tactics swaps the menus');
await page.screenshot({ path: '/tmp/runs-phone-menu.png' });
await page.tap('#blind-menu [data-go="streak"]');
await page.waitForFunction(() => window.__bt.runs.state.puzzle?.ready);
check(await vis(page, '#rn-keypad') && await vis(page, '#rn-board'), 'phone: board and keypad');
await page.screenshot({ path: '/tmp/runs-phone.png', fullPage: true });
const san = await right(page);
const keys = san.replace(/[+#]/g, '').match(/O-O-O|O-O|./g);
for (const k of keys) await page.tap(`#rn-keypad [data-k="${k}"]`);
await page.tap('#rn-keypad [data-k="go"]');
await wait(100);
check((await S(page)).blind || (await S(page)).score === 1, 'phone: a move on the keypad, pieces hidden');
await page.screenshot({ path: '/tmp/runs-phone-blind.png' });
await page.tap('#more-btn'); await wait(80);
check(await vis(page, '#more-menu'), 'phone: a tap on More opens its menu');

check(!errors.length, 'no page errors', errors.join(' | '));
await b.close();
console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
