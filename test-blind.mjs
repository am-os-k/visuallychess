// Blind tactics (December 2026; under the Blind tactics drop-down since December 17): the Lichess puzzle itself (no hidden plies), the opponent's
// last move played after a moment, the pieces hidden from your first move on (last move marked, an
// arrow for the reply), a wrong move costs rating and you try again, its own rating track "blind"
// (rated once per puzzle in Blind tactics, even if played in Visualisation tactics), its own settings
// (no hidden plies), and its line in the Stats tactics chart. Also the Rated / Casual switch of the three
// puzzle modes (casual: saved with c: 1, never rated, the puzzle counts as played). Screenshots go to /tmp/blind-*.png.
// Needs dist/ served on :8765.   node test-blind.mjs
import puppeteer from 'puppeteer-core';
import { deriveRatings, normaliseProgress, mergeProgress, BLIND_TRACK } from './src/progress-model.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };

// ---------------------------------------------------------------- model ---
const att = (u, t, id, h, ok = true) => ({ u, t, id, h, ok, pr: 1500, prd: 80 });
const p = deriveRatings(normaliseProgress({ attempts: [
  att('a1', 1, 'x', 6), att('a2', 2, 'x', BLIND_TRACK), att('a3', 3, 'x', BLIND_TRACK, false),
  att('a4', 4, 'y', BLIND_TRACK), att('a5', 5, 'y', 8), att('a6', 6, 'y', 6),
] }));
const d = Object.fromEntries(p.attempts.map((a) => [a.u, a.d]));
check(d.a1 != null && d.a2 != null, 'a puzzle from Visualisation tactics is rated once more in Blind tactics', JSON.stringify(d));
check(d.a3 === null, 'played again in Blind tactics: not rated');
check(d.a4 != null && d.a5 != null && d.a6 === null, 'Blind first, then Visualisation tactics: rated there once (and only once)');
check(p.ratings[BLIND_TRACK]?.n === 2 && p.ratings[6]?.n === 1 && p.ratings[8]?.n === 1, 'one rating track "blind"', Object.keys(p.ratings).join());
const m1 = mergeProgress(normaliseProgress({ attempts: [att('a2', 2, 'x', BLIND_TRACK)] }), normaliseProgress({ attempts: [att('a1', 1, 'x', 6)] }));
check(m1.ratings[BLIND_TRACK]?.n === 1 && m1.ratings[6]?.n === 1, 'merged copies rate the same way');

const q = deriveRatings(normaliseProgress({ attempts: [
  { ...att('c1', 1, 'z', BLIND_TRACK), c: 1 }, att('c2', 2, 'z', BLIND_TRACK), att('c3', 3, 'w', 6), { ...att('c4', 4, 'v', 6, false), c: 1 },
] }));
const dq = Object.fromEntries(q.attempts.map((a) => [a.u, a.d]));
check(dq.c1 === null && dq.c2 === null && dq.c3 != null && dq.c4 === null, 'casual results are never rated, and the puzzle counts as played', JSON.stringify(dq));
check(!q.ratings[BLIND_TRACK] && q.ratings[6]?.n === 1, 'casual results leave the ratings alone');

// ------------------------------------------------------------------ app ---
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const errors = [];
async function open(vp, ctx0 = null, tab = 'home') {
  const ctx = ctx0 || await b.createBrowserContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewport(vp);
  await page.evaluateOnNewDocument((t) => { try { if (!localStorage.getItem('bt.v1.tab')) localStorage.setItem('bt.v1.tab', t); } catch { /* */ } }, tab);
  await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__bt && window.__bt.runs && window.__bt.pool, { timeout: 60e3 });
  return page;
}
const vis = (page, sel) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; }).catch(() => false);
const C = (page) => page.evaluate(() => {
  const c = window.__bt.cur, cg = window.__bt.board;
  if (!c) return null;
  return { mode: c.mode, track: c.track, id: c.p.id, color: c.p.color, solution: c.p.solution, step: c.step, shown: c.shown, hidden: c.hidden,
    done: c.done, failed: c.failed, rated: c.rated, line: c.line.map((m) => m.san), fen: c.ch.fen(), startFen: c.startFen, hlen: c.p.hlen,
    boardFen: cg.getFen(), lastMove: cg.state.lastMove, shapes: cg.state.drawable.autoShapes.map((s) => `${s.orig}${s.dest}`),
    blind: document.getElementById('board').classList.contains('blind') };
});
async function type(page, san) { await page.$eval('#move-in', (e) => { e.value = ''; }); await page.type('#move-in', san); await page.keyboard.press('Enter'); }
const right = async (page) => { const c = await C(page); return c.solution[c.step]; };
const boardOf = (fen) => fen.split(' ')[0];

// --- computer: the menu, the first puzzle ---
let page = await open({ width: 1280, height: 860 });
const box = async (sel) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
const p0 = await box('#blind-btn');
await page.mouse.move(p0.x, p0.y);
await wait(80);
const items = await page.$$eval('#blind-menu [role=menuitem]', (bs) => bs.map((x) => `${x.textContent}:${x.dataset.go}`));
check(items.join() === 'Blind tactics:blind,Blind storm:storm,Blind streak:streak', 'Blind tactics menu', items.join());
await page.click('#blind-menu [data-go="blind"]');
await page.waitForFunction(() => window.__bt.cur?.mode === 'blind', { timeout: 10e3 });
check(await page.evaluate(() => window.__bt.tab) === 'blind', 'Blind tactics opens (page "blind")');
check(await page.$eval('#blind-btn', (e) => e.getAttribute('aria-selected')) === 'true'
  && await page.$eval('#vis-btn', (e) => e.getAttribute('aria-selected')) === 'false', 'the Blind tactics tab is marked');
check(await page.$eval('#r-plies', (e) => e.textContent) === 'Blind tactics', 'the strip says Blind tactics');
await page.click('#pane-train .guide-btn'); await wait(100);
check(await page.$eval('#guide-title', (e) => e.textContent) === 'Blind tactics' && await vis(page, '#guide-pop'), 'its ? opens its own guide');
await page.click('#guide-ok'); await wait(100);
let c = await C(page);
check(c.track === BLIND_TRACK && c.solution.length >= 3, 'a puzzle with at least two moves of yours, rated on "blind"', `${c.id} ${c.solution.length} plies`);
// before the opponent's move (it comes after 400 ms): the position before it, pieces shown
if (!c.shown) check(boardOf(c.boardFen) === boardOf(c.startFen) && !c.blind, 'first the position before the opponent\'s last move');
await page.waitForFunction(() => window.__bt.cur.shown, { timeout: 3000 });
await wait(300);
c = await C(page);
check(boardOf(c.boardFen) === boardOf(c.fen) && !c.blind && c.lastMove?.length === 2, 'then the opponent\'s move, marked, with the pieces in view', c.lastMove?.join());
check(c.line.length === 1 && (await page.$$eval('#moves .m', (ms) => ms.filter((m) => !m.classList.contains('muted')).length)) === 1, 'the move list shows that move');
await page.screenshot({ path: '/tmp/blind-start.png' });
// the whole pool: its own (bt, December 2026), never a puzzle of Visualisation tactics or Opening
const pool = await page.evaluate(() => {
  const P = window.__bt.pool(undefined, null, false, undefined, 'blind');
  const vis = [6, 12].flatMap((h) => window.__bt.pool(h, null, false, undefined, 'tactics')).concat(window.__bt.pool(undefined, null, false, null, 'opening'));
  return { n: P.length, all: window.__bt.parts.blind, own: P.every((p) => p.pools.join() === 'bt'), vis: vis.filter((p) => p.pools.includes('bt')).length,
    ok: P.every((p) => p.solution.length >= 3 && (p.hlen > 0 || p.st)), ph: P.reduce((a, p) => { a[p.ph]++; return a; }, { m: 0, o: 0, e: 0 }) };
});
check(pool.n > 0.9 * pool.all && pool.all > 0 && pool.own && pool.ok, 'pool: its own puzzles (bt), at least two moves of yours', `${pool.n} of ${pool.all}`);
check(pool.vis === 0, 'none of them in Visualisation tactics or Opening');
check(pool.ph.m > pool.ph.e && pool.ph.e > pool.ph.o && pool.ph.o > 0, 'middlegame, endgame and opening puzzles (Lichess phase tags)', JSON.stringify(pool.ph));

// --- your first move: the pieces go, the reply at once with an arrow ---
await type(page, await right(page));
await wait(50);
c = await C(page);
check(c.hidden && c.blind && c.step === 2 && !c.done, 'after your first move the pieces are hidden and the reply is played', `step ${c.step}`);
const reply = await page.evaluate(() => { const l = window.__bt.cur.line; const m = l[l.length - 1]; return `${m.from}${m.to}`; });
check(c.shapes.includes(reply) && c.lastMove?.join('') === reply, 'the reply is marked, with an arrow', `${c.shapes} ${c.lastMove}`);
check(boardOf(c.boardFen) === boardOf(c.fen), 'the board follows the real position (pieces hidden)');
await page.screenshot({ path: '/tmp/blind-hidden.png' });
const r0 = await page.evaluate(() => window.__bt.progress.ratings.blind?.r ?? 1500);
for (let k = 0; k < 20 && !(await C(page)).done; k++) { await type(page, await right(page)); await wait(40); }
c = await C(page);
check(c.done && !c.blind && !c.failed, 'solved: the pieces come back');
check(await page.$eval('#feedback', (e) => e.textContent) === 'Puzzle solved!', 'Puzzle solved!');
const pr = await page.evaluate(() => ({ r: window.__bt.progress.ratings.blind?.r, a: window.__bt.progress.attempts.at(-1) }));
check(pr.a.h === BLIND_TRACK && pr.a.ok && pr.a.d != null && pr.r > r0, 'a rated win on the blind track', `${Math.round(r0)} → ${Math.round(pr.r)}`);
check(await page.$eval('#r-delta', (e) => e.textContent).then((t) => /^\+\d+/.test(t)), 'the strip shows the gain');
check(await vis(page, '#btn-next') && await vis(page, '#review'), 'Next and the review buttons');
await page.screenshot({ path: '/tmp/blind-solved.png' });

// --- a wrong move: a miss, try again; then Show solution ---
await page.click('#btn-next');
await page.waitForFunction(() => window.__bt.cur && !window.__bt.cur.done && window.__bt.cur.step === 0, { timeout: 5000 });
// a move before the opponent's move is on the board: it shows at once, and the move counts
const wrongMove = await page.evaluate(() => {
  const c = window.__bt.cur, sol = c.p.solution[0];
  const ms = c.ch.moves().filter((m) => m !== sol && !m.includes('#'));
  return ms[0];
});
await type(page, wrongMove);
await wait(50);
c = await C(page);
check(c.shown && c.failed && c.rated && c.step === 0 && !c.hidden && !c.done, 'a wrong move: a miss, the pieces stay (no move of yours was made), try again', wrongMove);
check(/isn't the move/.test(await page.$eval('#feedback', (e) => e.textContent)), 'feedback: isn\'t the move');
const lost = await page.evaluate(() => window.__bt.progress.attempts.at(-1));
check(lost.h === BLIND_TRACK && !lost.ok && lost.d < 0, 'rated as a loss', String(lost.d));
await type(page, await right(page));
await wait(50);
check((await C(page)).blind, 'the right move then: pieces hidden');
await page.click('#btn-solution');
await wait(100);
c = await C(page);
check(c.done && !c.blind && /solution/.test(await page.$eval('#feedback', (e) => e.textContent)), 'Show solution: done, pieces back');

// --- settings: Blind tactics has its own, without hidden plies ---
await page.click('#btn-next');
await wait(100);
const before = await page.evaluate(() => ({ diff: (JSON.parse(localStorage.getItem('bt.v1.settings')) || {}).diff ?? '0' }));
await page.click('.tune[data-tune=train]');
await wait(100);
check(!(await vis(page, '#ss-plies')) && await vis(page, '#set-diff') && !(await vis(page, '#set-mg')) && await vis(page, '#ph-dual'), 'Blind tactics settings: no hidden plies, a phase mix instead of the middlegame share');
check(await page.$eval('#ph-range-val', (e) => e.textContent) === '10% opening · 70% middlegame · 20% endgame', 'phase mix, left to right: 10% opening, 70% middlegame, 20% endgame to begin with', await page.$eval('#ph-range-val', (e) => e.textContent));
check(/opening, .* middlegame, .* endgame/.test(await page.$eval('#pool-count', (e) => e.textContent)), 'and the pool by phase', await page.$eval('#pool-count', (e) => e.textContent));
await page.screenshot({ path: '/tmp/blind-settings.png' });
// the phase mix decides which phase comes (all of one phase: only that one while it has fresh puzzles)
const setPh = (lo, hi) => page.evaluate((a, b2) => { document.getElementById('ph-lo').value = a; const e = document.getElementById('ph-hi'); e.value = b2; e.dispatchEvent(new Event('change')); }, lo, hi);
const phases = () => page.evaluate(() => { const n = { m: 0, o: 0, e: 0 }; for (let i = 0; i < 40; i++) n[window.__bt.choose().p.ph]++; return n; });
await setPh(0, 0);
const allE = await phases();
await setPh(100, 100);
const allO = await phases();
await setPh(0, 100);
const allM = await phases();
await setPh(10, 80);
const mix = await phases();
check(allE.e === 40 && allO.o === 40 && allM.m === 40, 'phase mix 0/0/100: endgames only; 100/0/0: openings only; 0/100/0: middlegames only', `${JSON.stringify(allE)} ${JSON.stringify(allO)} ${JSON.stringify(allM)}`);
check(mix.m > mix.e && mix.m + mix.o + mix.e === 40, '10/70/20: mostly middlegames', JSON.stringify(mix));
check(JSON.stringify((await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.settings')))).bMix) === '{"lo":10,"hi":80}', 'kept in the settings');
check(await page.$eval('.tune[data-tune=train]', (e) => e.getAttribute('aria-label')) === 'Blind tactics settings', 'its settings button is named');
await page.select('#set-diff', '300');
await page.click('#set-side button[data-v="black"]');
await wait(100);
let s = await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.settings')));
check(s.bDiff === '300' && s.bSide === 'black' && s.diff === before.diff && s.side === 'any', 'its own difficulty and side', `${s.bDiff} ${s.bSide} / ${s.diff} ${s.side}`);
await page.click('[data-tune-done="train"]');
await wait(100);
c = await C(page);
check(c.color === 'black', 'solving as Black now');
const bId = c.id;
// Visualisation tactics: its own settings and an ordinary board
await page.evaluate(() => window.__bt.showTab('train'));
await page.waitForFunction(() => window.__bt.cur?.mode === 'tactics', { timeout: 10e3 });
c = await C(page);
check(!c.blind && c.track !== BLIND_TRACK, 'Visualisation tactics: no hidden pieces, its own track', String(c.track));
await page.click('.tune[data-tune=train]');
await wait(100);
check(await vis(page, '#ss-plies') && await page.$eval('#set-diff', (e) => e.value) === before.diff, 'Visualisation tactics settings: hidden plies and its own difficulty');
check(await page.$eval('.tune[data-tune=train]', (e) => e.getAttribute('aria-label')) === 'Visualisation tactics settings', 'named Visualisation tactics');
await page.click('[data-tune-done="train"]');
await page.evaluate(() => window.__bt.showTab('blind'));
await wait(100);
check(await page.evaluate(() => window.__bt.cur.mode) === 'blind' && (await C(page)).id === bId, 'back in Blind tactics, its puzzle kept');
await type(page, await right(page));
await wait(50);
check((await C(page)).blind, 'pieces hidden after the first move');
await page.evaluate(() => window.__bt.showTab('train'));
await wait(100);
check(!(await C(page)).blind, 'Visualisation tactics: board shows pieces');
await page.evaluate(() => window.__bt.showTab('blind'));
await wait(100);
c = await C(page);
check(c.mode === 'blind' && c.blind && c.hidden, 'back in Blind tactics: still hidden');

// --- Rated / Casual: each mode its own switch ---
await page.click('.tune[data-tune=train]');
await wait(100);
check(await vis(page, '#set-rated') && await page.$eval('#set-rated [data-v=rated]', (e) => e.getAttribute('aria-pressed')) === 'true', 'Blind tactics settings: Rated by default');
await page.click('#set-rated [data-v=casual]');
await wait(100);
s = await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.settings')));
check(s.bCasual === true && !s.tCasual && !s.oCasual, 'Casual for Blind tactics only', `${s.bCasual} ${s.tCasual} ${s.oCasual}`);
check(/Casual/.test(await page.$eval('#rated-note', (e) => e.textContent)), 'a note says what casual means');
await page.click('[data-tune-done="train"]');
await wait(100);
check(await page.$eval('#r-plies', (e) => e.textContent) === 'Blind tactics · casual', 'the strip says casual');
const rc0 = await page.evaluate(() => JSON.stringify(window.__bt.progress.ratings.blind));
for (let k = 0; k < 20 && !(await C(page)).done; k++) { await type(page, await right(page)); await wait(40); }
const ca = await page.evaluate(() => window.__bt.progress.attempts.at(-1));
check(ca.h === BLIND_TRACK && ca.c === 1 && ca.d === null, 'a casual result: saved with c: 1, not rated', JSON.stringify({ c: ca.c, d: ca.d }));
check(await page.evaluate(() => JSON.stringify(window.__bt.progress.ratings.blind)) === rc0, 'rating unchanged');
check(await page.$eval('#r-delta', (e) => e.textContent) === 'casual', 'the strip says casual instead of a change');
await page.click('#btn-next');
await page.click('.tune[data-tune=train]');
await wait(100);
await page.click('#set-rated [data-v=rated]');
await page.click('[data-tune-done="train"]');
await wait(100);
check(await page.$eval('#r-plies', (e) => e.textContent) === 'Blind tactics', 'back to rated');
await page.evaluate(() => window.__bt.showTab('opening'));
await page.waitForFunction(() => window.__bt.cur?.mode === 'opening', { timeout: 10e3 });
await page.click('.tune[data-tune=train]');
await wait(100);
check(await vis(page, '#set-rated') && await page.$eval('#set-rated [data-v=rated]', (e) => e.getAttribute('aria-pressed')) === 'true', 'Opening settings: its own switch, Rated');
await page.click('#set-rated [data-v=casual]');
await wait(100);
s = await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.settings')));
check(s.oCasual === true && s.bCasual === false && !s.tCasual, 'Casual for Opening only');
await page.click('#set-rated [data-v=rated]');
await page.click('[data-tune-done="train"]');
await page.evaluate(() => window.__bt.showTab('train'));
await page.waitForFunction(() => window.__bt.cur?.mode === 'tactics', { timeout: 10e3 });
await page.click('.tune[data-tune=train]');
await wait(100);
check(await page.$eval('#set-rated [data-v=rated]', (e) => e.getAttribute('aria-pressed')) === 'true', 'Visualisation tactics: its own switch, Rated');
await page.screenshot({ path: '/tmp/blind-rated-setting.png' });
await page.click('[data-tune-done="train"]');
await page.evaluate(() => window.__bt.showTab('blind'));
await wait(100);

// --- Stats: a row and a green line ---
await page.evaluate(() => window.__bt.showTab('stats'));
await wait(300);
const rows = await page.$$eval('#rt-t tr', (rs) => rs.map((r) => `${r.cells[0].textContent}${r.classList.contains('cur') ? '*' : ''}`));
check(rows[0] === 'Blind tactics*', 'Stats: Blind tactics first, highlighted', rows.join());
const lines = await page.$$eval('#chart-t path', (ps) => ps.map((x) => x.getAttribute('stroke')));
check(lines.includes('#2f9e44'), 'Stats: its line in green', lines.join());
check((await page.$eval('#legend-t', (e) => e.textContent)).includes('blind'), 'legend: blind');
check(/Blind tactics/.test(await page.$eval('#st-sum-list', (e) => e.textContent)), 'Overview: Blind tactics in the last 7 days');
await page.$eval('#st-tactics', (e) => e.scrollIntoView());
await page.screenshot({ path: '/tmp/blind-stats.png' });

// --- a reload opens Blind tactics again ---
await page.evaluate(() => window.__bt.showTab('blind'));
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt?.cur?.mode === 'blind', { timeout: 60e3 });
check(await page.evaluate(() => window.__bt.tab) === 'blind', 'after a reload: Blind tactics');
const kept = await page.evaluate(() => ({ r: window.__bt.progress.ratings.blind, n: window.__bt.progress.attempts.filter((a) => a.h === 'blind').length }));
check(kept.r && kept.r.n === 2 && kept.n === 3, 'the blind rating is recalculated from the results (the casual one left out)', JSON.stringify({ n: kept.r?.n, a: kept.n }));

// --- phone ---
const phone = await open({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, null, 'blind');
await phone.waitForFunction(() => window.__bt.cur?.mode === 'blind' && window.__bt.cur.shown, { timeout: 60e3 });
await wait(300);
await phone.screenshot({ path: '/tmp/blind-phone.png' });
await phone.evaluate(() => { const c = window.__bt.cur; document.getElementById('move-in').value = c.p.solution[0]; });
await phone.$eval('#move-form', (f) => f.requestSubmit());
await wait(300);
check(await phone.evaluate(() => document.getElementById('board').classList.contains('blind')), 'phone: pieces hidden after the first move');
await phone.screenshot({ path: '/tmp/blind-phone-hidden.png' });

check(!errors.length, 'no page errors', errors.join(' | '));
await b.close();
console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
