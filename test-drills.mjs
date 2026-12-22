// More → drills (src/drills.js): the More tab between Games and Stats opens a drop-down of five
// drills; each drill's options and Start; answering right and wrong in every drill; a 1:00 run is
// saved (progress.drills) and shows as a high score in Stats → Drills; drill runs merge like other
// results. Computer and phone sizes. Screenshots go to /tmp/drills-*.png.
// Needs dist/ served on :8765.   node test-drills.mjs
import puppeteer from 'puppeteer-core';
import { mergeProgress, normaliseProgress, drillStats, progressSince, counts } from './src/progress-model.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };

// ---------------------------------------------------------------- model ---
const a = normaliseProgress({ drills: [{ u: 'd1', t: 10, d: 'colour', s: 20, m: 1 }, { t: 11, d: 'diag', s: 5, m: 0 }, { t: 12, d: 'x' }, { u: 'd3', t: 13, d: 'colour', s: 25, m: 0 }] });
check(a.drills.length === 3 && a.drills.every((x) => typeof x.u === 'string'), 'drill runs are kept with ids, invalid ones dropped');
const b2 = normaliseProgress({ drills: [{ u: 'd9', t: 20, d: 'colour', s: 31, m: 2 }, { u: 'd1', t: 10, d: 'colour', s: 20, m: 1 }] });
const m = mergeProgress(a, b2), m2 = mergeProgress(b2, a);
check(m.drills.length === 4 && JSON.stringify(m.drills) === JSON.stringify(m2.drills), 'drill runs merge as a union, in any order');
const st = drillStats(m, 'colour');
check(st.best === 31 && st.n === 3 && st.last.s === 31 && Math.abs(st.avg - 76 / 3) < 1e-9, 'high score, runs and average per drill', JSON.stringify(st));
check(drillStats(m, 'bishop') === null, 'no runs, no high score');
check(mergeProgress(m, normaliseProgress({ clearedAt: 15 })).drills.length === 1, 'a reset clears older drill runs');
check(progressSince(m, 15).drills.length === 1 && counts(m).drills === 4, 'sync sends new drill runs; backups count them');

// ------------------------------------------------------------------ app ---
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const errors = [];
async function open(vp, extra = {}) {
  const ctx = await b.createBrowserContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewport(vp);
  await page.evaluateOnNewDocument(() => { try { if (!localStorage.getItem('bt.v1.tab')) localStorage.setItem('bt.v1.tab', 'home'); } catch { /* */ } });
  await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__bt && window.__bt.drills);
  return page;
}
const vis = (page, sel) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; }).catch(() => false);
const S = (page) => page.evaluate(() => window.__bt.drills.state);
const ans = (page) => page.evaluate(() => window.__bt.drills.answer());
const typeSq = async (page, s) => { await page.keyboard.press(s[0]); await page.keyboard.press(s[1]); };
const tapSq = async (page, s) => { await page.click(`#dr-pad button[data-k="${s[0]}"]`); await page.click(`#dr-pad button[data-k="${s[1]}"]`); };
async function openDrill(page, id) {
  await page.click('#more-btn');
  await page.waitForSelector('#more-menu:not([hidden])');
  await page.click(`#more-menu [data-drill="${id}"]`);
  await wait(100);
}
async function seg(page, k, v) { await page.click(`#dr-opts .dr-seg[data-k="${k}"] button[data-v="${v}"]`); await wait(50); }
const timeUp = (page) => page.evaluate(() => { window.__realNow ||= Date.now.bind(Date); Date.now = () => window.__realNow() + 61e3; });
const timeBack = (page) => page.evaluate(() => { if (window.__realNow) Date.now = window.__realNow; });

// --- computer ---
let page = await open({ width: 1280, height: 860 });
const tabs = await page.$$eval('.tabs button', (bs) => bs.map((x) => x.dataset.tab));
check(tabs.join() === 'home,train,blind,endgames,games,memo,drills,stats,settings', 'Drills sits after Memorisation, before Stats', tabs.join());
await page.click('#more-btn');
const items = await page.$$eval('#more-menu [data-drill]', (bs) => bs.map((x) => x.textContent));
check(items.join() === 'Coordinates,Square colours,Diagonals,Bishop moves,Knight moves', 'the menu lists the five drills in order', items.join());
await page.screenshot({ path: '/tmp/drills-menu.png', clip: { x: 0, y: 0, width: 1280, height: 330 } });
await page.keyboard.press('Escape');
check(await page.$eval('#more-menu', (e) => e.hidden), 'Esc closes the menu');
await page.click('#more-btn'); await page.mouse.click(600, 600);
check(await page.$eval('#more-menu', (e) => e.hidden), 'a click elsewhere closes the menu');
check(await page.evaluate(() => window.__bt.tab) === 'home', 'opening the menu does not leave the page');

// Coordinates: board without coordinates or pieces; find mode
await openDrill(page, 'coord');
check(await page.evaluate(() => window.__bt.tab) === 'drills' && await vis(page, '#dr-board') && await vis(page, '#dr-intro'), 'Coordinates opens with its board and Start');
check(await page.$eval('#more-btn', (e) => e.getAttribute('aria-selected')) === 'true', 'the More tab is marked while a drill is open');
check(await page.$$eval('#dr-board coords', (c) => c.length) === 0 && await page.$$eval('#dr-board piece', (p) => p.length) === 0, 'no coordinates, no pieces by default');
const segs = await page.$$eval('#dr-opts .dr-seg', (ss) => ss.map((s) => s.dataset.k));
check(segs.join() === 'mode,side,time' && await vis(page, '#dr-pieces'), 'options: find/name, side, show pieces, time', segs.join());
await page.click('#dr-pieces'); await wait(100);
check(await page.$$eval('#dr-board piece', (p) => p.length) === 32, 'Show pieces puts the pieces on');
await page.click('#dr-pieces'); await wait(50);
check((await S(page)).opts.side === 'random', 'the side is Random by default');
check(!(await vis(page, '#dr-side')), 'the start screen does not say which side you play');
await page.click('#dr-start'); await wait(100);
let s = await S(page);
const orient = await page.$eval('#dr-board', (e) => (e.classList.contains('orientation-black') ? 'black' : 'white'));
check(await vis(page, '#dr-side') && orient === s.run.side && (await page.$eval('#dr-side', (e) => e.textContent)).includes(`You play the ${s.run.side} pieces`), 'after Start the board turns to your side and the line under it says which', `${s.run.side} / ${orient}`);
const SIDE = s.run.side;
check(s.phase === 'run' && await vis(page, '.dr-big'), 'find: the square to find shows on the board', await page.$eval('#dr-ov', (e) => e.textContent));
await page.screenshot({ path: '/tmp/drills-coord-find.png' });
async function clickSquare(page, sqr, side) {
  const r = await page.$eval('#dr-board', (e) => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width }; });
  const f = sqr.charCodeAt(0) - 97, rk = Number(sqr[1]) - 1, c = r.w / 8;
  const x = side === 'white' ? f : 7 - f, y = side === 'white' ? 7 - rk : rk;
  await page.mouse.click(r.x + (x + 0.5) * c, r.y + (y + 0.5) * c);
}
for (let i = 0; i < 3; i++) { const q = await ans(page); await clickSquare(page, q, SIDE); await wait(30); }
const q1 = await ans(page);
await clickSquare(page, q1 === 'a1' ? 'b1' : 'a1', SIDE);
s = await S(page);
check(s.run.right === 3 && s.run.bad === 1 && await ans(page) === q1, 'find: right clicks score, a wrong one is a mistake and the square stays', `${s.run.right}/${s.run.bad}`);
await timeUp(page); await wait(250);
s = await S(page);
check(s.phase === 'done' && await page.$eval('#dr-res-score', (e) => e.textContent) === '3', 'after 1:00 the result shows');
check(/first high score/i.test(await page.$eval('#dr-res-note', (e) => e.textContent)), 'the first run is the first high score');
const saved = await page.evaluate(() => window.__bt.progress.drills);
check(saved.length === 1 && saved[0].d === `coord:find:${SIDE}` && saved[0].s === 3 && saved[0].m === 1, 'the run is saved, with its side', JSON.stringify(saved));
await page.click('#dr-options'); await wait(50);
check(new RegExp(`High scores: White ${SIDE === 'white' ? 3 : '—'} · Black ${SIDE === 'black' ? 3 : '—'}`).test(await page.$eval('#dr-best', (e) => e.textContent)), 'Random: the start screen shows the high score of each side', await page.$eval('#dr-best', (e) => e.textContent));
await seg(page, 'side', SIDE === 'white' ? 'black' : 'white');
check(/No high score yet/.test(await page.$eval('#dr-best', (e) => e.textContent)), 'the other side has its own high score');
await seg(page, 'side', 'random');
await page.reload({ waitUntil: 'networkidle0' }); await page.waitForFunction(() => window.__bt && window.__bt.drills);
check(await page.evaluate(() => window.__bt.tab) === 'drills' && (await S(page)).cur === 'coord', 'the app reopens on the drill used last');

// Coordinates: name mode, black side
await seg(page, 'mode', 'name'); await seg(page, 'side', 'black');
check(/lights up/.test(await page.$eval('#dr-desc', (e) => e.textContent)), 'name: its own description');
await page.click('#dr-start'); await wait(100);
check(await vis(page, '.dr-hl') && await vis(page, '#dr-pad'), 'name: a square lights up; letter and number buttons');
await page.screenshot({ path: '/tmp/drills-coord-name.png' });
const hl = await page.$eval('.dr-hl', (e) => e.getAttribute('style'));
let q = await ans(page);
const f = q.charCodeAt(0) - 97, rk = Number(q[1]) - 1;
check(hl.includes(`left:${(7 - f) * 12.5}%`) && hl.includes(`top:${rk * 12.5}%`), 'the lit square is right on a board seen from Black', `${q} ${hl}`);
check((await page.$eval('#dr-side', (e) => e.textContent)).includes('black pieces'), 'Black chosen: "You play the black pieces"');
await typeSq(page, q); await wait(30);
await tapSq(page, await ans(page)); await wait(30);
q = await ans(page);
await typeSq(page, q === 'a1' ? 'a2' : 'a1'); await wait(30);
s = await S(page);
check(s.run.right === 2 && s.run.bad === 1, 'name: typed and tapped answers count, a wrong one is a mistake', `${s.run.right}/${s.run.bad}`);
await page.click('#dr-stop'); await wait(50);
check((await S(page)).phase === 'done' && /not counted/.test(await page.$eval('#dr-res-note', (e) => e.textContent)), 'Stop ends a run without counting it');
check((await page.evaluate(() => window.__bt.progress.drills)).length === 1, 'a stopped run is not saved');
await page.click('#dr-options');
check(!(await vis(page, '#dr-side')), 'back on the start screen the side line is gone');

// Square colours: no board; ← light, → dark; a wrong answer costs a point
await openDrill(page, 'colour');
check(await page.$eval('#layout', (e) => e.classList.contains('noboard')) && !(await vis(page, '#dr-board')), 'colours: no board');
check((await page.$$eval('#dr-opts .dr-seg', (x) => x.map((e) => e.dataset.k))).join() === 'time', 'colours: 1:00 or ∞');
check(await page.$eval('#dr-light', (e) => getComputedStyle(e).backgroundColor) === 'rgb(255, 255, 255)' && await page.$eval('#dr-dark', (e) => getComputedStyle(e).backgroundColor) === 'rgb(0, 0, 0)', 'colours: plain white and black boxes');
await page.keyboard.press('Enter'); await wait(80);
check((await S(page)).phase === 'run' && await vis(page, '#dr-colours'), 'Enter starts; two colour boxes');
await page.screenshot({ path: '/tmp/drills-colour.png' });
const light = (x) => (x.charCodeAt(0) - 97 + Number(x[1]) - 1) % 2 === 1;
for (let i = 0; i < 4; i++) { const x = await ans(page); await page.keyboard.press(light(x) ? 'ArrowLeft' : 'ArrowRight'); }
{ const x = await ans(page); await page.click(light(x) ? '#dr-light' : '#dr-dark'); }
{ const x = await ans(page); await page.keyboard.press(light(x) ? 'ArrowRight' : 'ArrowLeft'); }
s = await S(page);
check(s.run.right === 5 && s.run.bad === 1 && await page.$eval('#dr-score', (e) => e.textContent) === '4', 'colours: 5 right and 1 wrong make 4 points');
await timeUp(page); await wait(250);
check(await page.$eval('#dr-res-score', (e) => e.textContent) === '4', 'colours: the result is 4');
await page.keyboard.press('Enter'); await wait(80);
check((await S(page)).phase === 'run', 'Enter starts again');
await timeBack(page);
await page.click('#dr-stop');

// Diagonals, first without a clock
await openDrill(page, 'diag');
await seg(page, 'time', 0);
await page.click('#dr-start'); await wait(250);
check(!(await vis(page, '#dr-time')) && !(await vis(page, '#dr-bar')) && await vis(page, '#dr-stop') && await vis(page, '#dr-score'), '∞: no clock at all, only the score and Stop');
await page.click('#dr-stop'); await page.click('#dr-options');
await seg(page, 'time', 60);
await page.click('#dr-start'); await wait(80);
check(await vis(page, '#dr-time') && await vis(page, '#dr-bar'), '1:00: the clock is back');
check(await vis(page, '#dr-q') && (await page.$$('#dr-slots .dr-slot')).length === 4, 'diagonals: the square and four boxes');
let D = await ans(page);
await page.screenshot({ path: '/tmp/drills-diag.png' });
await typeSq(page, D[1][1]); await typeSq(page, D[1][0]); await typeSq(page, D[0][0]);
check((await S(page)).run.right === 3 && await page.$eval('#dr-score', (e) => e.textContent) === '3', 'diagonals: a point for every right square');
await page.keyboard.press('z');
const wrongSq = ['a1', 'h8', 'a8', 'h1', 'b2'].find((x) => !D.flat().includes(x));
await typeSq(page, wrongSq);
s = await S(page);
check(s.run.bad === 1 && s.run.slots.length === 3, 'diagonals: a square on neither diagonal is a mistake and is not kept');
await typeSq(page, D[0][1]); await wait(30);
s = await S(page);
check(s.run.right === 4 && s.run.slots.length === 0, 'diagonals: both diagonals, either end first and in any order: 4 points, then the next square');
D = await ans(page);
{ // the first end of one diagonal, then an end of the other one (not also an end of the first)
  const second = D[1].find((x) => !D[0].includes(x));
  await typeSq(page, D[0].find((x) => !D[1].includes(x)) || D[0][0]); await typeSq(page, second);
}
check((await S(page)).run.bad === 2, 'diagonals: the second end must be on the same diagonal');
await page.click('#dr-stop');
{ // edge squares: none among the first 5 of a run, then about 1 in 20 (never a corner)
  await page.click('#dr-options'); await seg(page, 'time', 0);
  const runs = [];
  for (let r = 0; r < 3; r++) {
    await page.click('#dr-start'); await wait(50);
    runs.push(await page.evaluate(() => {
      const key = (k) => document.querySelector(`#dr-pad button[data-k="${k}"]`).click();
      const qs = [];
      for (let i = 0; i < 150; i++) {
        qs.push(window.__bt.drills.state.run.q);
        for (const s of window.__bt.drills.answer().flat()) { key(s[0]); key(s[1]); }
      }
      return qs;
    }));
    await page.click('#dr-stop'); await page.click('#dr-options');
  }
  const edge = (x) => 'ah'.includes(x[0]) || '18'.includes(x[1]), later = runs.flatMap((q) => q.slice(5));
  const nEdge = later.filter(edge).length;
  check(runs.every((q) => q.slice(0, 5).every((x) => !edge(x))), 'diagonals: the first 5 squares of a run are never on the edge', runs.map((q) => q.slice(0, 5).join(' ')).join(' | '));
  check(nEdge >= 5 && nEdge <= 50 && !later.some((x) => ['a1', 'h1', 'a8', 'h8'].includes(x)), 'diagonals: later, about 1 square in 20 is on the edge, never a corner', `${nEdge} of ${later.length}`);
  await seg(page, 'time', 60);
}

// Bishop moves
await openDrill(page, 'bishop');
check(/Impossible!/.test(await page.$eval('#dr-desc', (e) => e.textContent)), 'bishop: the description mentions Impossible!');
await page.click('#dr-start'); await wait(80);
check(await vis(page, '#dr-next') && await vis(page, '#dr-impossible') && (await page.$$('#dr-slots .dr-slot')).length === 2, 'bishop: two boxes, Next and Impossible!');
let tries = 0, sawOne = false, sawImp = false, sawTwo = false;
while (tries++ < 120 && !(sawOne && sawImp && sawTwo)) {
  const v = await ans(page), before = (await S(page)).run.right;
  if (v === 'impossible') { sawImp = true; await page.click('#dr-impossible'); }
  else { if (v.length === 1) sawOne = true; else sawTwo = true; for (const x of v) await tapSq(page, x); await page.keyboard.press('Enter'); }
  await wait(20);
  if ((await S(page)).run.right !== before + 1) { check(false, 'bishop: a right answer scores', JSON.stringify(v)); break; }
}
await page.screenshot({ path: '/tmp/drills-bishop.png' });
check(sawOne && sawTwo && sawImp, 'bishop: one-square, two-square and impossible questions all come up and score', `${sawOne} ${sawTwo} ${sawImp} after ${tries}`);
{
  const v = await ans(page);
  if (v === 'impossible') await page.click('#dr-next'); else await page.click('#dr-impossible');
  await wait(30);
  s = await S(page);
  check(s.run.bad === 1 && s.run.lock && (await page.$eval('#dr-fb', (e) => e.textContent)).length > 0, 'bishop: a wrong answer shows the right one for a moment', await page.$eval('#dr-fb', (e) => e.textContent));
  await wait(1600);
  check(!(await S(page)).run.lock, 'then the next pair comes');
}
await page.click('#dr-stop');

// Knight moves: all squares, then the journey
await openDrill(page, 'knight');
await page.click('#dr-start'); await wait(80);
let K = await ans(page);
for (const x of K.slice(0, -1)) await typeSq(page, x);
await typeSq(page, K[0]);
check((await S(page)).run.bad === 0, 'knight: a square entered twice is not a mistake');
const kq = (await S(page)).run.q;
const notK = ['a1', 'b1', 'c1', 'd1', 'e1', 'f1', 'g1', 'h1', 'd4', 'e5'].find((x) => !K.includes(x) && x !== kq);
await typeSq(page, notK);
check((await S(page)).run.bad === 1, 'knight: a square it cannot reach is a mistake');
await page.screenshot({ path: '/tmp/drills-knight.png' });
await page.click('#dr-next'); await wait(30);
check((await S(page)).run.lock && /Missed/.test(await page.$eval('#dr-fb', (e) => e.textContent)), 'knight: Next with a square missing shows what you missed');
check((await S(page)).run.right === K.length - 1, 'knight: a point for every right square, kept when you missed one', `${(await S(page)).run.right} of ${K.length}`);
await wait(1600);
const K1 = K.length;
K = await ans(page);
for (const x of K) await typeSq(page, x);
await page.keyboard.press('Enter'); await wait(30);
check((await S(page)).run.right === K1 - 1 + K.length && (await S(page)).run.slots.length === 0, 'knight: all squares, then Next: the next knight');
await page.click('#dr-stop'); await page.click('#dr-options');
await seg(page, 'mode', 'path');
await page.click('#dr-start'); await wait(80);
let [from, to] = await ans(page);
// walk a shortest route (breadth-first search in the test)
const KN = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const nb = (x) => KN.map(([df, dr]) => [x.charCodeAt(0) - 97 + df, Number(x[1]) - 1 + dr]).filter(([u, v]) => u >= 0 && u < 8 && v >= 0 && v < 8).map(([u, v]) => String.fromCharCode(97 + u) + (v + 1));
const shortest = (a, z) => {
  const prev = new Map([[a, null]]), todo = [a];
  while (todo.length) { const x = todo.shift(); for (const y of nb(x)) if (!prev.has(y)) { prev.set(y, x); todo.push(y); } }
  const r = []; for (let x = z; x !== a; x = prev.get(x)) r.unshift(x);
  return r;
};
let route = shortest(from, to);
const bad = ['a1', 'h8', 'd4', 'e5', 'a8'].find((x) => !nb(from).includes(x));
await typeSq(page, bad);
check((await S(page)).run.bad === 1, 'journey: a square that is no knight jump is a mistake');
await typeSq(page, route[0]);
await page.keyboard.press('Backspace');
check((await S(page)).run.slots.length === 1, 'journey: ⌫ takes back a jump');
for (const x of route) await typeSq(page, x);
await wait(30);
check((await S(page)).run.right === route.length && /shortest route/.test(await page.$eval('#dr-fb', (e) => e.textContent)), 'journey: the shortest route scores its length (a jump taken back with ⌫ costs nothing)', `${from}→${to} via ${route.join(' ')}: ${(await S(page)).run.right}`);
let journeyTotal = route.length;
{ // a detour of 2 jumps (out and back) costs 2 points, but a journey always scores at least 1
  [from, to] = await ans(page);
  route = shortest(from, to);
  const detour = nb(from).find((x) => x !== to);
  for (const x of [detour, from, ...route]) await typeSq(page, x);
  await wait(30);
  const want = Math.max(1, route.length - 2), fb = await page.$eval('#dr-fb', (e) => e.textContent);
  journeyTotal += want;
  check((await S(page)).run.right === journeyTotal && fb === `+${want}: done in ${route.length + 2} jumps (shortest: ${route.length}).`, 'journey: 2 extra jumps cost 2 points, at least 1 point', `${from}→${to} shortest ${route.length}: ${fb}`);
}
await page.screenshot({ path: '/tmp/drills-journey.png' });
await timeUp(page); await wait(250);

// leaving a run, Stats
await timeBack(page);
await page.click('#dr-again'); await wait(50);
await page.click('.tabs [data-tab="train"]'); await wait(50);
check((await S(page)).phase === 'intro', 'leaving the page stops a run');
await page.click('.tabs [data-tab="stats"]'); await wait(100);
const rows = await page.$$eval('#dr-stats tr', (tr) => tr.map((r) => [...r.cells].map((c) => c.textContent)));
const fi = SIDE === 'white' ? 0 : 1;
check(rows.length === 9 && rows[fi].join('|') === `Coordinates: find, ${SIDE === 'white' ? 'White' : 'Black'}|3|3|1` && rows[1 - fi][1] === '—' && rows[4].join('|') === 'Square colours|4|4|1' && rows[8][0] === 'Knight: journey' && rows[8][1] === String(journeyTotal) && rows[5][1] === '—',
  'Stats → Drills: best, average and runs per drill, Coordinates per side', JSON.stringify(rows));
await page.evaluate(() => { window.__bt.progress.drills.push({ u: 'old1', t: Date.now() - 1e6, d: 'coord:find', s: 7, m: 0 }); window.__bt.showTab('home'); window.__bt.showTab('stats'); });
const rows2 = await page.$$eval('#dr-stats tr', (tr) => tr.map((r) => r.cells[0].textContent + '|' + r.cells[1].textContent));
check(rows2.length === 10 && rows2.includes('Coordinates: find, either side|7'), 'runs saved before sides counted show as "either side"', JSON.stringify(rows2));
await page.evaluate(() => { window.__bt.progress.drills.push({ u: 'old2', t: Date.now() - 1e6, d: 'diag', s: 9, m: 0 }, { u: 'old3', t: Date.now() - 1e6, d: 'knight:moves', s: 6, m: 1 }, { u: 'old4', t: Date.now() - 1e6, d: 'knight:path', s: 2, m: 0 }); window.__bt.showTab('home'); window.__bt.showTab('stats'); });
const rows3 = await page.$$eval('#dr-stats tr', (tr) => tr.map((r) => r.cells[0].textContent + '|' + r.cells[1].textContent));
const sum = await page.$eval('#st-sum-list', (e) => e.textContent);
check(JSON.stringify(rows3) === JSON.stringify(rows2) && rows3.includes('Diagonals|—') && /Drill high scores/.test(sum) && !/diag|knight:/.test(sum),
  'runs from before points per square show nowhere: not in Stats → Drills, not in the summary', JSON.stringify(rows3) + ' ' + sum);
check(await page.$eval('#st-drills', (e) => !e.nextElementSibling || (e.nextElementSibling.id === 'st-memo' && !e.nextElementSibling.nextElementSibling)), 'the Drills box is at the bottom of Stats (only Memorised games below it, as in the More menu)');
await page.screenshot({ path: '/tmp/drills-stats.png', fullPage: false, clip: await page.$eval('#st-drills', (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y + window.scrollY, width: r.width, height: r.height }; }) }).catch(() => {});
await page.close();

// --- phones ---
for (const vp of [{ width: 375, height: 667 }, { width: 390, height: 700 }]) {
  page = await open({ ...vp, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const fit = await page.evaluate(() => { const t = document.querySelector('.tabs'), top = document.querySelector('.top'); return { tabs: t.scrollWidth <= t.clientWidth + 1, top: top.scrollWidth <= document.documentElement.clientWidth + 1, h: top.offsetHeight }; });
  check(fit.tabs && fit.top && fit.h < 60, `${vp.width}px: the tabs fit on one line with More`, JSON.stringify(fit));
  await page.tap('#more-btn'); await wait(80);
  const box = await page.$eval('#more-menu', (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, w: document.documentElement.clientWidth }; });
  check(box.l >= 0 && box.r <= box.w, `${vp.width}px: the menu stays on screen`, JSON.stringify(box));
  if (vp.width === 390) await page.screenshot({ path: '/tmp/drills-phone-menu.png' });
  await page.tap('#more-menu [data-drill="coord"]'); await wait(100);
  await seg(page, 'mode', 'name');
  await page.tap('#dr-start'); await wait(100);
  const fitName = await page.evaluate(() => ({ y: window.scrollY, board: document.querySelector('#dr-board').getBoundingClientRect().top - document.querySelector('.top').getBoundingClientRect().bottom,
    pad: document.querySelector('#dr-pad').getBoundingClientRect().bottom }));
  check(fitName.y === 0 && fitName.board >= 0 && fitName.pad <= vp.height, `${vp.width}px: coordinates (name): the run starts at the top; board and buttons fit on the screen`, JSON.stringify(fitName));
  check(!(await page.evaluate(() => document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName))), `${vp.width}px: no text box, so no phone keyboard`);
  if (vp.width === 390) await page.screenshot({ path: '/tmp/drills-phone-name.png' });
  await page.tap('#dr-stop'); await page.tap('#dr-options');
  await seg(page, 'mode', 'find');
  await page.tap('#dr-start'); await wait(100);
  if (vp.width === 390) await page.screenshot({ path: '/tmp/drills-phone-find.png' });
  { // tap the right square
    const q = await ans(page);
    const r = await page.$eval('#dr-board', (e) => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width }; });
    const sd = (await S(page)).run.side;
    const c = r.w / 8, f0 = q.charCodeAt(0) - 97, r0 = Number(q[1]) - 1;
    const fx = sd === 'white' ? f0 : 7 - f0, ry = sd === 'white' ? 7 - r0 : r0;
    await page.touchscreen.tap(r.x + (fx + 0.5) * c, r.y + (ry + 0.5) * c); await wait(50);
    check((await S(page)).run.right === 1, `${vp.width}px: tapping the square counts`);
  }
  await page.tap('#dr-stop');
  for (const id of ['diag', 'bishop', 'knight']) {
    await page.tap('#more-btn'); await wait(60);
    await page.tap(`#more-menu [data-drill="${id}"]`); await wait(80);
    await page.tap('#dr-start'); await wait(80);
    const bottom = await page.evaluate(() => Math.max(...['#dr-pad', '#dr-acts'].map((q) => document.querySelector(q).getBoundingClientRect().bottom)));
    check(bottom <= vp.height, `${vp.width}px: ${id}: everything fits without scrolling`, `bottom ${Math.round(bottom)}`);
    if (vp.width === 390) await page.screenshot({ path: `/tmp/drills-phone-${id}.png` });
    await page.tap('#dr-stop');
  }
  await page.close();
}

check(errors.length === 0, 'no page errors', errors.join(' | '));
await b.close();
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
