// Touch on a phone with dragging on: a quick swipe that starts on the board scrolls the page and
// plays nothing; a finger that rests for a moment drags; taps still work. Both on the hidden puzzle
// board (src/blindinput.js) and on the board you look back on afterwards (src/board.js touchHold).
// Also the small "Next puzzle" under the board in the narrow layout.
// Needs dist/ served on :8765.   node test-touch.mjs
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';

const SHOTS = '/home/claude/shots';
mkdirSync(SHOTS, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage();
await page.setViewport({ width: 390, height: 600, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.evaluateOnNewDocument(() => { try { localStorage.setItem('bt.v1.tab', 'train'); } catch { /* */ } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && window.__bt.cur);
const { TOUCH_HOLD_MS: HOLD } = await import('./src/board.js').catch(() => ({ TOUCH_HOLD_MS: 100 }));

// centre of a square on #board, in page coordinates of the viewport
async function xy(sq) {
  const box = await (await page.$('#board cg-board')).boundingBox(), s = box.width / 8;
  const black = await page.$eval('#board', (e) => e.classList.contains('orientation-black'));
  let f = 'abcdefgh'.indexOf(sq[0]), r = 8 - Number(sq[1]);
  if (black) { f = 7 - f; r = 7 - r; }
  return [box.x + (f + 0.5) * s, box.y + (r + 0.5) * s];
}
const T = page.touchscreen;
// a quick swipe up (finger moving from the start), as when scrolling
async function swipeUp(sq, dy = 160) {
  const [x, y] = await xy(sq);
  await T.touchStart(x, y);
  for (let i = 1; i <= 6; i++) { await T.touchMove(x, y - (dy * i) / 6); await wait(8); }
  await T.touchEnd(); await wait(350);
}
// rest the finger, then drag to another square
async function holdDrag(from, to, rest = HOLD + 80) {
  const [x1, y1] = await xy(from), [x2, y2] = await xy(to);
  await T.touchStart(x1, y1); await wait(rest);
  for (let i = 1; i <= 8; i++) { await T.touchMove(x1 + ((x2 - x1) * i) / 8, y1 + ((y2 - y1) * i) / 8); await wait(16); }
  await T.touchEnd(); await wait(400);
}
// no rest: finger down and dragging at once (what used to be a drag, now a swipe)
async function flick(from, to) {
  const [x1, y1] = await xy(from), [x2, y2] = await xy(to);
  const d = Math.hypot(x2 - x1, y2 - y1), n = Math.max(2, Math.min(8, Math.floor(d / 20)));   // at least 20 px per step
  await T.touchStart(x1, y1);
  for (let i = 1; i <= n; i++) await T.touchMove(x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n);
  await T.touchEnd(); await wait(400);
}
async function tap(sq) { const [x, y] = await xy(sq); await T.touchStart(x, y); await wait(40); await T.touchEnd(); await wait(250); }
const scrollTop = () => page.evaluate(() => window.scrollTo(0, 0));
const scrolled = () => page.evaluate(() => Math.round(window.scrollY));
const pz = () => page.evaluate(() => { const c = window.__bt.cur; return { step: c.step, failed: c.failed, done: c.done, line: c.line.length }; });
// the next solution move as squares
const nextMove = () => page.evaluate(() => {
  const c = window.__bt.cur, san = c.p.ss.split(' ')[c.step];
  const m = c.ch.moves({ verbose: true }).find((x) => x.san === san);
  return m && { from: m.from, to: m.to };
});
// two squares that are no move at all (an empty square to somewhere): any swipe that became a move would be a miss
const pieces = () => page.evaluate(() => [...window.__bt.cur.ch.board().flat().filter(Boolean)].map((p) => p.square));

// --------------------------------------------------- hidden puzzle board ---
check(await page.$eval('#board cg-board', (e) => getComputedStyle(e).touchAction) === 'pan-y', 'puzzle board: page may scroll vertically over it');
await scrollTop();
let before = await pz();
const occupied = await pieces();
await swipeUp(occupied[Math.floor(occupied.length / 2)]);
let after = await pz();
check(await scrolled() > 20, 'quick swipe on the hidden board scrolls the page', `scrollY ${await scrolled()}`);
check(after.step === before.step && !after.failed, 'quick swipe plays nothing (no miss)', JSON.stringify(after));
await scrollTop(); await wait(200);
let m = await nextMove();
await flick(m.from, m.to);
after = await pz();
check(after.step === before.step && !after.failed, 'drag without resting: no move', JSON.stringify(after));
await scrollTop(); await wait(200);
m = await nextMove();
await holdDrag(m.from, m.to);
after = await pz();
check(after.step > before.step && !after.failed, 'rest, then drag: the move is played', `${m.from}-${m.to} ${JSON.stringify(after)}`);
check(await scrolled() === 0, 'no scrolling while dragging', `scrollY ${await scrolled()}`);
await wait(800);
if (!after.done) {
  // tap, tap (once the reply has been played and the board takes moves again)
  await page.waitForFunction(() => !window.__bt.cur.busy && !window.__bt.cur.done, { timeout: 5000 }).catch(() => {});
  m = await nextMove();
  before = await pz();
  await tap(m.from); await tap(m.to);
  after = await pz();
  check(after.step > before.step && !after.failed, 'tap, tap: the move is played', `${m.from}-${m.to} ${JSON.stringify(after)}`);
  await wait(800);
}
// finish the puzzle by typing what is left
for (let k = 0; k < 6 && !(await pz()).done; k++) {
  const san = await page.evaluate(() => { const c = window.__bt.cur; return c.p.ss.split(' ')[c.step]; });
  await page.$eval('#move-in', (e) => { e.value = ''; }); await page.type('#move-in', san); await page.keyboard.press('Enter'); await wait(700);
}
check((await pz()).done, 'puzzle finished');
await page.evaluate(() => document.activeElement?.blur());

// --------------------------------------------------- small Next under the board ---
await scrollTop(); await wait(300);
const mini = await page.$eval('#pz-next-mini', (e) => { const r = e.getBoundingClientRect(); return { shown: !e.hidden && r.height > 0, bottom: Math.round(r.bottom), vh: innerHeight }; });
check(mini.shown && mini.bottom <= mini.vh, 'phone: small Next puzzle visible without scrolling', JSON.stringify(mini));
await page.screenshot({ path: `${SHOTS}/touch-next-mini.png` });

// --------------------------------------------------- board after the puzzle (chessground) ---
const line = () => page.$eval('#pz-an', (e) => e.querySelector('.an-line')?.textContent.replace(/\s+/g, ' ').trim() || '');
await page.click('#rv-first'); await wait(400);
// a legal move in the position shown first (the puzzle's start), not a promotion
const pick = await page.evaluate(() => ({ fen: window.__bt.cur.startFen, game: window.__bt.cur.line[0] }));
const { Chess } = await import('chess.js');
const ch = new Chess(pick.fen);
const moves = ch.moves({ verbose: true });
// not the move of the game (playing that just follows the game: no "Your line")
const gameMove = (g) => g && (g.san || g.m || g.move || (typeof g === 'string' ? g : ''));
const gm = gameMove(pick.game);
const cand = moves.find((x) => !x.promotion && x.san !== gm && x.lan !== gm && `${x.from}${x.to}` !== gm) || moves[0];
await scrollTop(); await wait(200);
await swipeUp(cand.from);
check(await scrolled() > 20, 'after the puzzle: quick swipe on a piece scrolls the page', `scrollY ${await scrolled()}`);
check(await line() === '', 'after the puzzle: the swipe plays nothing');
await scrollTop(); await wait(200);
await flick(cand.from, cand.to);
check(await line() === '', 'after the puzzle: drag without resting plays nothing', await line());
await scrollTop(); await wait(200);
await holdDrag(cand.from, cand.to);
let l = await line();
check(/Your line/.test(l), 'after the puzzle: rest, then drag plays the move', `${cand.san}: ${l}`);
check(await scrolled() === 0, 'after the puzzle: no scrolling while dragging');
await page.click('#pz-an .an-back'); await wait(300);
await page.click('#rv-first'); await wait(400);
await tap(cand.from); await tap(cand.to);
l = await line();
check(/Your line/.test(l), 'after the puzzle: tap, tap plays the move', `${cand.san}: ${l}`);
await page.click('#pz-an .an-back'); await wait(300);

// Next from the small button
const id0 = await page.evaluate(() => window.__bt.cur.p.id);
await page.click('#pz-next-mini'); await wait(800);
check(await page.evaluate((id) => window.__bt.cur.p.id !== id && !window.__bt.cur.done, id0), 'small Next starts the next puzzle');
check(await page.$eval('#pz-next-mini', (e) => e.hidden), 'small Next hidden while solving');

// --------------------------------------------------- desktop ---
await page.setViewport({ width: 1280, height: 900 }); await wait(300);
const solve = await page.evaluate(() => window.__bt.cur.p.ss.split(' '));
for (let i = 0; i < solve.length; i += 2) {
  await page.$eval('#move-in', (e) => { e.value = ''; e.focus(); }); await page.type('#move-in', solve[i]); await page.keyboard.press('Enter'); await wait(500);
}
check(await page.$eval('#pz-next-mini', (e) => !e.hidden && getComputedStyle(e).display === 'none'), 'desktop: no small Next (the big one is beside the board)');

check(!errors.length, 'no page errors', errors.slice(0, 3).join(' | '));
await b.close();
console.log(failures ? `${failures} FAILED` : 'all touch tests passed');
process.exit(failures ? 1 : 0);
