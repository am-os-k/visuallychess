// Moves by mouse and touch (src/blindinput.js): drag or two clicks, only the start square lights up
// (piece or not), no move dots anywhere; a puzzle counts an impossible move as a miss, games ignore
// it; promotion picker for real pawn promotions; boards after a puzzle take moves with both off; Settings switches; page text selectable, boards and buttons not.
//   (serve dist/ on :8765 first)
import puppeteer from 'puppeteer-core';
import { FEATURES } from './src/features.js';
import { Chess } from 'chess.js';
import { resolveMove } from './src/notation.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (ok, what, extra = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${extra ? ' — ' + extra : ''}`); if (!ok) fails++; };

// ---------------------------------------------------------------- resolveMove (plain Node) ---
{
  const c = new Chess('r3k2r/pPpp1ppp/8/8/8/8/PPPP1PPP/R3K2R w KQkq - 0 1');
  check(resolveMove(c, { from: 'e1', to: 'h1' })?.san === 'O-O', 'king onto its rook castles short');
  check(resolveMove(c, { from: 'e1', to: 'a1' })?.san === 'O-O-O', 'king onto its rook castles long');
  check(resolveMove(c, { from: 'e1', to: 'g1' })?.san === 'O-O', 'king two squares castles');
  check(resolveMove(c, { from: 'b7', to: 'a8', promotion: 'n' })?.san === 'bxa8=N', 'promotion takes the chosen piece');
  check(resolveMove(c, { from: 'b7', to: 'b8' })?.promotion === 'q', 'promotion without a choice is a queen');
  check(resolveMove(c, { from: 'a1', to: 'a8' }) === null, 'blocked rook: no move');
  check(resolveMove(c, { from: 'e4', to: 'e5' }) === null, 'empty square: no move');
  check(resolveMove(c, { from: 'e8', to: 'e7' }) === null, 'opponent piece: no move');
  const r = new Chess('4k3/R7/8/8/8/8/8/4K3 w - - 0 1');
  check(resolveMove(r, { from: 'a7', to: 'a8', promotion: 'n' })?.san === 'Ra8+', 'a promotion choice for a rook is ignored');
}

const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage();
// dragging and clicking are off by default (test-vote.mjs checks that); this test starts with both on
await page.evaluateOnNewDocument(() => { try { localStorage.setItem('bt.v1.tab', 'train'); if (!localStorage.getItem('bt.v1.settings')) localStorage.setItem('bt.v1.settings', JSON.stringify({ dragMoves: true, clickMoves: true })); } catch { /* */ } });
await page.setViewport({ width: 1280, height: 900 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.text())) errors.push(m.text()); });
await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));

// ------------------------------------------------------------------------------- helpers ---
// (the board is scrolled fully into view first: a click outside the window reaches nothing, and
// starting an endgame from the side panel can leave the page scrolled down)
const pos = (sel, sq) => page.evaluate((sel, sq) => {
  const w = document.querySelector(sel);
  const b0 = w.getBoundingClientRect();
  if (b0.top < 0 || b0.bottom > innerHeight) w.scrollIntoView({ block: 'nearest' });
  const r = w.querySelector('cg-board').getBoundingClientRect();
  const white = !w.classList.contains('orientation-black');
  const f = 'abcdefgh'.indexOf(sq[0]), k = Number(sq[1]) - 1;
  const col = white ? f : 7 - f, row = white ? 7 - k : k;
  return { x: r.left + (col + 0.5) * r.width / 8, y: r.top + (row + 0.5) * r.height / 8 };
}, sel, sq);
const click = async (sel, sq) => { const p = await pos(sel, sq); await page.mouse.click(p.x, p.y); await wait(60); };
const drag = async (sel, a, z) => {
  const p = await pos(sel, a), q = await pos(sel, z);
  await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.mouse.move(q.x, q.y, { steps: 8 }); await page.mouse.up(); await wait(60);
};
const marks = (sel) => page.evaluate((sel) => {
  const w = document.querySelector(sel), sq = [...w.querySelectorAll('cg-board square')];
  const key = (el) => el.cgKey;
  return { from: sq.filter((e) => e.classList.contains('vc-from')).map(key), dots: sq.filter((e) => /move-dest|premove-dest/.test(e.className)).length,
    selected: sq.filter((e) => e.classList.contains('selected')).length };
}, sel);
const pz = () => page.evaluate(() => {
  const c = window.__bt.cur;
  return { step: c.step, failed: c.failed, done: c.done, busy: !!c.busy, color: c.p.color, fen: c.ch.fen(), start: c.startFen,
    sol: c.p.solution[c.step], fb: document.getElementById('feedback').textContent, shown: window.__bt.board.getFen(),
    tries: window.__bt.progress.attempts.length, id: c.p.id };
});
const fromTo = (fen, san) => { const m = new Chess(fen).move(san); return [m.from, m.to]; };
const emptySquares = (fen) => { const c = new Chess(fen); const out = []; for (const f of 'abcdefgh') for (let r = 1; r <= 8; r++) if (!c.get(f + r)) out.push(f + r); return out; };
const freshPuzzle = async () => { await page.evaluate(() => { document.getElementById('btn-solution').click(); }); await wait(100); await page.click('#btn-next'); await wait(300); };
const B = '#board';

// --------------------------------------------------------------------------------- puzzle ---
let s = await pz();
const [e1, e2] = emptySquares(s.fen);
await click(B, e1);
let m = await marks(B);
check(m.from.length === 1 && m.from[0] === e1 && !m.dots && !m.selected, 'click on an empty square highlights it, nothing else', JSON.stringify(m));
await click(B, e1);
check((await marks(B)).from.length === 0 && !(await pz()).failed, 'second click on it: deselected, no miss');
await click(B, e1); await page.keyboard.press('Escape'); await wait(50);
check((await marks(B)).from.length === 0, 'Esc takes the selection back');
await click(B, e1); await page.click('#r-val'); await wait(50);
check((await marks(B)).from.length === 0 && !(await pz()).failed, 'click outside the board takes it back, no miss');

// correct move with two clicks
s = await pz();
let [f, t] = fromTo(s.fen, s.sol);
await click(B, f);
m = await marks(B);
check(m.from[0] === f && !m.dots && !m.selected, 'first click: only the start square lights up', JSON.stringify(m));
await click(B, t);
let s2 = await pz();
check(s2.step === s.step + 1 && !s2.failed, 'two clicks play the right move', s2.fb);
// (a one-move puzzle is solved by it, and a solved puzzle jumps to its final position)
check(s2.done || s2.shown.split(' ')[0] === new Chess(s.start).fen().split(' ')[0] || s.start.startsWith('8/8/8/8/8/8/8/8'), 'the board still shows the starting position (until solved)');
check((await marks(B)).from.length === 0, 'highlight gone after the move');
if (!s2.done) {
  await page.waitForFunction(() => !window.__bt.cur.busy && !window.__bt.cur.done);
  s = await pz(); [f, t] = fromTo(s.fen, s.sol);
  await drag(B, f, t);
  s2 = await pz();
  check(s2.step === s.step + 1 && !s2.failed, 'dragging plays the right move', s2.fb);
  if (!s2.done) {
    await page.waitForFunction(() => !window.__bt.cur.busy && !window.__bt.cur.done);
    s = await pz();
    await page.type('#move-in', s.sol); await page.keyboard.press('Enter'); await wait(100);
    check((await pz()).step === s.step + 1, 'typing still works after mouse moves');
  }
}

// wrong / impossible move = a miss, named by squares only
await freshPuzzle();
s = await pz();
const [x1, x2] = emptySquares(s.fen);
await drag(B, x1, x2);
s2 = await pz();
check(s2.failed && s2.tries === s.tries + 1 && s2.fb.includes(`${x1}–${x2}`) && /isn't the move/.test(s2.fb), 'impossible drag (no piece there) is a miss', s2.fb);

// promotion picker: only for a pawn that can promote (position swapped in for the test)
await freshPuzzle();
const promoPuzzle = (white) => page.evaluate((white) => {
  const c = window.__bt.cur;
  c.ch.load(white ? 'r3k3/1P6/8/8/8/8/R7/4K3 w - - 0 1' : '4k3/r7/8/8/8/8/1p6/R3K3 b - - 0 1');
  c.p = { ...c.p, solution: [white ? 'b8=N' : 'b1=N'] }; c.step = 0;
}, white);
s = await pz();
const W = s.color === 'white';
await promoPuzzle(W);
const [pa, pz8, rk, rk8, bad8] = W ? ['b7', 'b8', 'a2', 'a8', 'c8'] : ['b2', 'b1', 'a7', 'a1', 'c1'];
await click(B, rk); await click(B, rk8);
s2 = await pz();
check(!(await page.$(`${B} .vc-promo`)) && s2.failed, 'rook to the last rank: no picker, judged at once (a miss here)', s2.fb);
await freshPuzzle(); await promoPuzzle(W);
await click(B, pa); await click(B, bad8);
s2 = await pz();
check(!(await page.$(`${B} .vc-promo`)) && s2.failed && s2.fb.includes(`${pa}–${bad8}`), 'pawn to the last rank where it can\'t go: no picker, a miss', s2.fb);
await freshPuzzle(); await promoPuzzle(W);
await click(B, pa); await click(B, pz8);
let picker = await page.$$eval(`${B} .vc-promo square`, (q) => q.map((e) => e.dataset.p));
check(picker.join() === 'queen,knight,rook,bishop', 'pawn promoting: picker opens', picker.join());
const pieceShown = await page.$eval(`${B} .vc-promo piece`, (e) => getComputedStyle(e).opacity === '1' && getComputedStyle(e).backgroundImage.includes('url'));
check(pieceShown, 'picker shows the pieces');
const corner = await pos(B, W ? 'h1' : 'h8');
await page.mouse.click(corner.x, corner.y); await wait(60);
s2 = await pz();
check(!(await page.$(`${B} .vc-promo`)) && !s2.failed && s2.step === 0, 'clicking beside the picker cancels, no miss');
await drag(B, pa, pz8);
await page.click(`${B} .vc-promo square[data-p=knight]`); await wait(100);
s2 = await pz();
check(s2.done && !s2.failed, 'dragging the pawn and picking a knight solves it', s2.fb);

// Settings switches
await freshPuzzle();
await page.click('[data-tab=settings]'); await wait(100);
check(await page.$eval('#set-drag', (e) => e.checked) && await page.$eval('#set-click', (e) => e.checked), 'both switches on by default');
await page.click('#set-click'); await page.click('[data-tab=train]'); await wait(150);
s = await pz(); [f, t] = fromTo(s.fen, s.sol);
await click(B, f);
check((await marks(B)).from.length === 0, 'clicking off: a click leaves nothing selected');
await click(B, t);
check((await pz()).step === s.step && !(await pz()).failed, 'clicking off: two clicks do nothing');
await drag(B, f, t);
check((await pz()).step === s.step + 1, 'clicking off: dragging still works');
await page.click('[data-tab=settings]'); await page.click('#set-click'); await page.click('#set-drag'); await page.click('[data-tab=train]'); await wait(150);
await freshPuzzle();
s = await pz(); [f, t] = fromTo(s.fen, s.sol);
await drag(B, f, t);
check((await pz()).step === s.step && !(await pz()).failed, 'dragging off: a drag does nothing');
check(await page.$eval(`${B} cg-board`, (e) => getComputedStyle(e).touchAction) !== 'none', 'dragging off: the board lets the page scroll on phones');
await click(B, f); await click(B, t);
check((await pz()).step === s.step + 1, 'dragging off: two clicks still work');
await page.click('[data-tab=settings]'); await page.click('#set-click'); await page.click('[data-tab=train]'); await wait(150);
await freshPuzzle();
s = await pz(); [f, t] = fromTo(s.fen, s.sol);
await click(B, f); await click(B, t); await drag(B, f, t);
check((await pz()).step === s.step && !(await pz()).failed && (await marks(B)).from.length === 0, 'both off: the board takes no moves');
const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.settings')));
check(saved.dragMoves === false && saved.clickMoves === false, 'switches are saved');
// both off: after the puzzle you can still drag and click on the board
const reviewMove = async (how) => {
  await page.click('#btn-solution'); await wait(300);
  await page.click('#rv-first'); await wait(200);
  const mv = await page.evaluate(() => { const d = window.__bt.board.state.movable.dests; const e = d && [...d.entries()][0]; return e ? [e[0], e[1][0]] : null; });
  if (how === 'drag') await drag(B, mv[0], mv[1]); else { await click(B, mv[0]); await click(B, mv[1]); }
  await wait(100);
  return page.evaluate((to) => window.__bt.board.state.pieces.has(to) && window.__bt.board.state.lastMove?.[1] === to, mv[1]);
};
check(await reviewMove('click'), 'both off: after the puzzle two clicks move a piece');
await freshPuzzle();
check(await reviewMove('drag'), 'both off: after the puzzle dragging moves a piece');
await freshPuzzle();
s = await pz(); [f, t] = fromTo(s.fen, s.sol);
await click(B, f); await click(B, t);
check((await pz()).step === s.step, 'both off: the next puzzle takes no board moves again');
await page.click('[data-tab=settings]'); await page.click('#set-drag'); await page.click('[data-tab=train]'); await wait(150);
check(!(await reviewMove('click')), 'only dragging on: after the puzzle clicks stay off');
await freshPuzzle();
check(await reviewMove('drag'), 'only dragging on: after the puzzle dragging works');
await freshPuzzle();
await page.click('[data-tab=settings]'); await page.click('#set-click'); await page.click('[data-tab=train]'); await wait(150);
check(await page.$eval(`${B} cg-board`, (e) => getComputedStyle(e).touchAction) === 'none', 'dragging on: no page scrolling from the board (as on Lichess)');

// after the puzzle: the analysis board moves real pieces, still without dots
await page.click('#btn-solution'); await wait(300);
await page.click('#rv-first'); await wait(200);
const mv = await page.evaluate(() => { const d = window.__bt.board.state.movable.dests; const e = d && [...d.entries()][0]; return e ? [e[0], e[1][0]] : null; });
if (mv) {
  await click(B, mv[0]);
  m = await marks(B);
  check(m.selected === 1 && !m.dots && !m.from.length, 'analysis board: piece selected, no move dots', JSON.stringify(m));
  await click(B, mv[1]);
  check(await page.evaluate((to) => window.__bt.board.state.pieces.has(to), mv[1]), 'analysis board: the piece moved');
} else check(false, 'analysis board has moves');

// page text is selectable again; boards and buttons are not
const sel = await page.evaluate(() => ({ body: getComputedStyle(document.body).userSelect,
  board: getComputedStyle(document.querySelector('.cg-wrap')).userSelect,
  button: getComputedStyle(document.querySelector('button')).userSelect,
  input: getComputedStyle(document.getElementById('move-in')).userSelect }));
const dds = await page.$$('#info dd');   // a line without a link (a click on the puzzle link selects nothing)
const plain = await page.$$eval('#info dd', (d) => d.findIndex((x) => !x.querySelector('a')));
const st = dds[Math.max(0, plain)]; const bb = await st.boundingBox();   // (short labels and messages aren't selectable)
await page.mouse.click(bb.x + 5, bb.y + bb.height / 2, { count: 3 }); await wait(50);
const picked = await page.evaluate(() => window.getSelection().toString());
await page.evaluate(() => window.getSelection().removeAllRanges());
check(sel.body !== 'none' && sel.input !== 'none' && sel.board === 'none' && sel.button === 'none' && picked.trim() !== '',
  'page text is selectable, boards and buttons are not', JSON.stringify(sel) + ' picked=' + JSON.stringify(picked));

// ------------------------------------------------------------------------ blindfold endgame ---
await page.click('[data-tab=endgames]'); await wait(300);
await page.evaluate(() => document.querySelector('#eg-mode [data-v=blind]')?.click()); await wait(800);
await page.evaluate(() => { window.__bt.tune('endgames', false); window.__bt.egNew(); });
await page.waitForFunction(() => window.__bt.eg && !window.__bt.eg.thinking && window.__bt.eg.ch.turn() === window.__bt.eg.color[0], { timeout: 60000 });
const E = '#eg-board';
// moves listed quiet ones first: no promotion (that opens the picker) and not ending the game, so a
// random endgame position doesn't end the test early
const eg = () => page.evaluate(() => { const g = window.__bt.eg, C = g.ch.constructor;
  const ends = (m) => { const c = new C(g.ch.fen()); c.move(m); return c.isGameOver(); };
  const ms = g.ch.moves({ verbose: true }), quiet = ms.filter((x) => !x.promotion && !ends(x.san));
  return { n: g.san.length, fen: g.ch.fen(), color: g.color, hidden: g.hidden, note: document.getElementById('eg-note').textContent,
    moves: (quiet.length ? quiet : ms).concat(ms.filter((x) => !quiet.includes(x))).map((x) => [x.from, x.to]) }; });
let g = await eg();
const mine = new Chess(g.fen).board().flat().filter((p) => p && p.color === g.color[0]).map((p) => p.square);
const own = mine.find((q) => g.moves.some(([a]) => a === q)) || mine[0];
const bad = 'abcdefgh'.split('').flatMap((fl) => [1, 2, 3, 4, 5, 6, 7, 8].map((r) => fl + r)).find((q) => q !== own && !g.moves.some(([a, z]) => a === own && z === q) && !(new Chess(g.fen).get(q)?.color === g.color[0]));
await click(E, own);
m = await marks(E);
check(m.from[0] === own && !m.selected && !m.dots, 'endgame: own piece clicked, only its square lights up', JSON.stringify(m));
await click(E, bad);
let g2 = await eg();
check(g2.n === g.n && /illegal moves: 1/.test(g2.note) && (await marks(E)).from.length === 0, 'endgame: an illegal move plays nothing and is counted', `${own}-${bad} ${g2.note}`);
const em = emptySquares(g.fen)[0];
await click(E, em); await click(E, bad);
check((await eg()).n === g.n, 'endgame: move from an empty square does nothing');
await drag(E, g.moves[0][0], g.moves[0][1]);
g2 = await eg();
check(g2.n === g.n + 1 && g2.hidden, 'endgame: dragging plays the move, pieces hide');
await page.waitForFunction(() => { const g = window.__bt.eg; return g.done || (!g.thinking && g.ch.turn() === g.color[0]); }, { timeout: 60000 });
if (await page.$eval('#eg-pop', (e) => !e.hidden)) { await page.keyboard.press('Escape'); await wait(100); }   // "the win slipped" popup
g = await eg();
if (!(await page.evaluate(() => window.__bt.eg.done))) {
  await click(E, g.moves[0][0]);
  check((await marks(E)).from[0] === g.moves[0][0], 'endgame (hidden): start square lights up');
  await click(E, g.moves[0][1]);
  check((await eg()).n === g.n + 1, 'endgame (hidden): two clicks play the move');
}

// ------------------------------------------------------------------- blindfold game vs Maia ---
await page.click('[data-tab=games]'); await wait(300);
await page.evaluate(() => document.querySelector('#gm-section [data-v=maia]')?.click()); await wait(300);
await page.$eval('#pl-color [data-v=white]', (e) => e.click()); await page.$eval('#pl-view [data-v=blind]', (e) => e.click()); await page.$eval('#pl-mode [data-v=casual]', (e) => e.click());
await page.click('#pl-new');
await page.waitForFunction(() => window.__bt.pl && !window.__bt.pl.done && !window.__bt.pl.thinking, { timeout: 120000 });
const M = '#pl-board';
const pl = () => page.evaluate(() => window.__bt.pl.san.length);
await click(M, 'e2'); m = await marks(M);
check(m.from[0] === 'e2' && !m.selected && !m.dots, 'Maia game: only the start square lights up', JSON.stringify(m));
await click(M, 'e5');
check(await pl() === 0 && !(await page.$eval('#pl-note', (e) => e.textContent)), 'Maia game: illegal move does nothing');
await drag(M, 'g1', 'f3');
check(await pl() === 1, 'Maia game: dragging plays the move');
await page.waitForFunction(() => window.__bt.pl.san.length === 2 && !window.__bt.pl.thinking, { timeout: 60000 });
await click(M, 'e1'); await click(M, 'g1');
check(await pl() === 2, 'Maia game: castling not possible yet, nothing happens');
await click(M, 'e2'); await click(M, 'e4');
check(await pl() === 3, 'Maia game: two clicks play the move');
await page.waitForFunction(() => window.__bt.pl.san.length === 4 && !window.__bt.pl.thinking, { timeout: 60000 });
await page.$eval('#pl-view [data-v=board]', (e) => e.click());   // takes effect from the next game
await page.click('#pl-resign'); await wait(300);
await page.click('#pl-new');
await page.waitForFunction(() => window.__bt.pl && !window.__bt.pl.done && !window.__bt.pl.thinking, { timeout: 60000 });
if (FEATURES.maiaBoard) {   // games with the board are parked since December 2026
  await click(M, 'e2'); m = await marks(M);
  check(m.selected === 1 && !m.dots && !m.from.length, 'Maia game with the board: piece selected, no move dots', JSON.stringify(m));
  await click(M, 'e4');
  check(await pl() === 1, 'Maia game with the board: two clicks play the move');
}
await page.click('#pl-resign'); await wait(200);
await page.$eval('#pl-view [data-v=blind]', (e) => e.click());

// --------------------------------------------------------------------------- phone (touch) ---
await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
s = await pz(); [f, t] = fromTo(s.fen, s.sol);
let p1 = await pos(B, f), p2 = await pos(B, t);
await page.evaluate(() => document.getElementById('board').scrollIntoView({ block: 'center' })); await wait(200);
p1 = await pos(B, f); p2 = await pos(B, t);
await page.touchscreen.tap(p1.x, p1.y); await wait(80);
check((await marks(B)).from[0] === f, 'phone: a tap lights up the square');
await page.touchscreen.tap(p2.x, p2.y); await wait(80);
s2 = await pz();
check(s2.step === s.step + 1 && !s2.failed, 'phone: two taps play the move', s2.fb);
if (!s2.done) {
  await page.waitForFunction(() => !window.__bt.cur.busy && !window.__bt.cur.done);
  s = await pz(); [f, t] = fromTo(s.fen, s.sol);
  p1 = await pos(B, f); p2 = await pos(B, t);
  await page.touchscreen.touchStart(p1.x, p1.y);
  for (let i = 1; i <= 8; i++) await page.touchscreen.touchMove(p1.x + (p2.x - p1.x) * i / 8, p1.y + (p2.y - p1.y) * i / 8);
  await page.touchscreen.touchEnd(); await wait(80);
  s2 = await pz();
  check(s2.step === s.step + 1 && !s2.failed, 'phone: a finger drag plays the move', s2.fb);
}
await page.screenshot({ path: '/home/claude/shots/mouse-phone.png' });

check(!errors.length, 'no page errors', errors.join('; '));
console.log(fails ? `${fails} failed` : 'all checks passed');
await b.close();
process.exit(fails ? 1 : 0);
