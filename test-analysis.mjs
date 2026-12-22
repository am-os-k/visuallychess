// Looking back with Stockfish: after a puzzle, an endgame and in the miniatures (Browse and after a
// Memory run). Needs dist/ served on :8765.   node test-analysis.mjs
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { Chess } from 'chess.js';
import { FEATURES } from './src/features.js';

const SHOTS = '/home/claude/shots';
mkdirSync(SHOTS, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage(); await page.setViewport({ width: 1280, height: 900 });
await page.evaluateOnNewDocument(() => { try { localStorage.setItem('bt.v1.tab', 'train'); } catch { /* */ } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
let step = 'start';
page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${step}] ${m.text()}`); });
await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));

// click a move on a board: square names, with the board's orientation
async function boardMove(sel, from, to) {
  const box = await (await page.$(sel)).boundingBox(), sq = box.width / 8;
  const black = await page.$eval(sel, (e) => e.querySelector('cg-container cg-board') && e.classList.contains('orientation-black'));
  const xy = (s) => { let f = 'abcdefgh'.indexOf(s[0]), r = 8 - Number(s[1]); if (black) { f = 7 - f; r = 7 - r; } return [box.x + (f + 0.5) * sq, box.y + (r + 0.5) * sq]; };
  const [x1, y1] = xy(from), [x2, y2] = xy(to);
  await page.mouse.click(x1, y1); await wait(80); await page.mouse.click(x2, y2); await wait(250);
}
const anState = (box) => page.$eval(box, (e) => ({ shown: !e.hidden, on: !!e.querySelector('.an-on')?.checked,
  out: ((e.querySelector('.an-out')?.textContent || '') + ' ' + [...e.querySelectorAll('.an-pv')].map((x) => x.textContent.replace(/\s+/g, ' ').trim()).join(' / ')).trim(),
  pvs: e.querySelectorAll('.an-pv').length, line: e.querySelector('.an-line')?.textContent.replace(/\s+/g, ' ').trim() || '' }));
const ready = (box) => page.waitForFunction((b) => document.querySelector(`${b} .an-pv`) || /Checkmate|Stalemate|Draw/.test(document.querySelector(`${b} .an-out`).textContent), { timeout: 15000 }, box);
const arrows = (board) => page.$$eval(`${board} .cg-shapes > g > g`, (g) => g.length);

// ---------------------------------------------------------------- puzzle ---
const sol = await page.evaluate(() => window.__bt.cur.p.ss.split(' '));
check(await page.$eval('#pz-an', (e) => e.hidden), 'no analysis while solving');
for (let i = 0; i < sol.length; i += 2) {
  await page.$eval('#move-in', (e) => { e.value = ''; e.focus(); }); await page.type('#move-in', sol[i]); await page.keyboard.press('Enter'); await wait(450);
}
let s = await anState('#pz-an');
check(s.shown && !s.on, 'after the puzzle: Stockfish switch shown, off by default', JSON.stringify(s));
check(await arrows('#board') === 0, 'no arrow while Stockfish is off');
check(await page.$eval('#pz-an', (e) => !e.querySelector('.an-tip') && !/Step back and move/.test(e.textContent)), 'Stockfish off: no tip either');
await page.click('#pz-an .an-switch'); await wait(200);
await ready('#pz-an');
s = await anState('#pz-an');
console.log('  final position:', s.out);
check(await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.settings')).engineOn) === true, 'switch remembered');
check(await page.$eval('#pz-an', (e) => !e.querySelector('.an-tip') && !/Tap a line/.test(e.textContent)), 'Stockfish on: no tip under the lines');
// step back to the shown position and try another move
await page.click('#rv-first'); await wait(300);
await page.waitForFunction(() => document.querySelector('#pz-an .an-pv'), { timeout: 15000 });
s = await anState('#pz-an');
check(s.pvs === 1 && /depth \d+/.test(s.out) && await arrows('#board') === 1, 'start position: one line (eval + moves) + one arrow', s.out);
await page.screenshot({ path: `${SHOTS}/an-puzzle.png` });
// tapping the engine line plays its first move: that leaves the game line if it differs, else follows it
await page.click('#pz-an .an-pv'); await wait(400);
s = await anState('#pz-an');
console.log('  after tapping the line:', s.line || '(followed the game move)', '| view', await page.evaluate(() => window.__bt.cur.view));
// a move that differs from the game's, chosen with chess.js
await page.click('#rv-first'); await wait(300);
const { fen, first } = await page.evaluate(() => ({ fen: window.__bt.cur.startFen, first: window.__bt.cur.line[0] }));
const other = new Chess(fen).moves({ verbose: true }).find((m) => !(m.from === first.from && m.to === first.to));
await boardMove('#board', other.from, other.to);
s = await anState('#pz-an');
check(/Your line:/.test(s.line), 'own move starts a side line', s.line);
await wait(1500);
check(await arrows('#board') === 1, 'engine arrow in the side line');
await page.screenshot({ path: `${SHOTS}/an-puzzle-line.png` });
await page.keyboard.press('ArrowLeft'); await wait(200);
await page.click('#pz-an .an-back'); await wait(200);
check(!(await anState('#pz-an')).line, 'Back to the game drops the side line');
await page.click('#btn-next'); await wait(400);
check(await page.$eval('#pz-an', (e) => e.hidden) && await arrows('#board') === 0, 'next puzzle: analysis closed, no arrow');
// Show solution: lands on the first move of the solution, highlighted in the list
await page.click('#btn-solution'); await wait(400);
const sv = await page.evaluate(() => { const c = window.__bt.cur, i = c.line.findIndex((m) => m.kind === 'shown');
  return { view: c.view, first: i + 1, curText: document.querySelector('#moves .m.cur')?.textContent, san: c.line[i].san, n: c.line.length }; });
check(sv.view === sv.first && sv.curText === sv.san && sv.view < sv.n, 'Show solution goes to the first solution move', JSON.stringify(sv));
await page.click('#btn-next'); await wait(400);

// Give up shows only after your first move: play one legal move that doesn't end the game, wait for the reply
const egFirstMove = async (pg) => {
  const san = await pg.evaluate(() => { const ch = window.__bt.eg.ch;
    return ch.moves().find((m) => { ch.move(m); const over = ch.isGameOver(); ch.undo(); return !over; }); });
  await pg.$eval('#eg-move', (e, v) => { e.value = v; e.form.requestSubmit(); }, san);
  await pg.waitForFunction(() => window.__bt.eg.moves > 0 && !window.__bt.eg.thinking, { timeout: 20000 });
  if (await pg.evaluate(() => window.__bt.eg.alert)) await pg.$eval('#eg-continue', (e) => e.click());   // the move gave away the win
};
// ---------------------------------------------------------------- endgame ---
step = 'endgame';
await page.click('[data-tab=endgames]'); await wait(400);
await page.evaluate(() => document.querySelector('#eg-mode [data-v=blind]')?.click()); await wait(300);   // (the switch is parked when speed endgames are off)
await page.evaluate(() => { window.__bt.tune('endgames', false); window.__bt.egNew(); }); await page.waitForFunction(() => window.__bt.eg && !window.__bt.eg.thinking, { timeout: 20000 });
await egFirstMove(page);
await page.click('#eg-giveup'); await wait(400);
await page.click('#eg-pop-x').catch(() => {}); await wait(200);
s = await anState('#eg-an');
check(s.shown && s.on, 'endgame over: analysis with Stockfish already on (remembered)', s.out);
check(!(await page.$eval('#eg-board', (e) => e.classList.contains('blind'))), 'pieces visible after the game');
await ready('#eg-an');
check(await arrows('#eg-board') === 1, 'arrow on the endgame board', (await anState('#eg-an')).out);
await page.screenshot({ path: `${SHOTS}/an-endgame.png` });
await page.click('#eg-next'); await page.waitForFunction(() => window.__bt.eg && !window.__bt.eg.done && !window.__bt.eg.thinking, { timeout: 20000 });
check(await page.$eval('#eg-an', (e) => e.hidden), 'next position: analysis closed');

if (FEATURES.miniatures) {   // parked in src/features.js: nothing to test then
  // ------------------------------------------------------------ miniatures ---
  step = 'mini';
  await page.evaluate(() => window.__bt.showTab('memo')); await wait(400);
  await page.click('#mm-folders [data-folder=main]'); await wait(300);
  await page.click('#mm-learn .gm-row[data-id]'); await wait(400);
  s = await anState('#gm-an-browse');
  check(s.shown, 'Browse: Stockfish switch there too');
  await page.click('#gm-next'); await page.click('#gm-next'); await wait(300);
  check(await page.$eval('#gm-pos', (e) => e.textContent).then((t) => t.startsWith('2 /')), 'Browse steps through the game');
  await boardMove('#gm-board', 'a2', 'a3');
  s = await anState('#gm-an-browse');
  check(/Your line: 2\.\s?a3/.test(s.line) && /Your line from move 2/.test(await page.$eval('#gm-pos', (e) => e.textContent)), 'Browse: own move makes a side line', s.line);
  await page.click('#gm-an-browse .an-back'); await wait(200);
  // Memory run, then look back
  step = 'memory';
  await page.click('#gm-mode button[data-v=memory]'); await wait(300);
  check(await page.$eval('#gm-an-mem', (e) => e.hidden), 'no analysis during a Memory run');
  const moves = await page.evaluate(() => window.__bt.memo.game.moves);
  for (const m of moves) { await page.$eval('#gm-move', (e) => { e.value = ''; }); await page.type('#gm-move', m); await page.keyboard.press('Enter'); await wait(60); }
  await wait(400);
  s = await anState('#gm-an-mem');
  check(s.shown && (await page.evaluate(() => window.__bt.memo.pr.done)), 'after the Memory run: analysis shown');
  await page.click('#gm-an-mem [data-a=first]'); await wait(300);
  check(await page.$$eval('#gm-pmoves .m.click', (m) => m.length) === moves.length, 'move list clickable after the run');
  await (await page.$$('#gm-pmoves .m.click'))[0].click(); await wait(300);
  await page.waitForFunction(() => document.querySelector('#gm-an-mem .an-pv'), { timeout: 15000 });
  check(await arrows('#gm-board') === 1, 'Stockfish arrow after the run', (await anState('#gm-an-mem')).out);
  await page.screenshot({ path: `${SHOTS}/an-mini.png` });
  // three lines (Settings), shown when the board is back in view
  await page.click('[data-tab=settings]'); await wait(300);
  await page.$eval('#set-lines', (e) => { e.value = '3'; e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); }); await wait(200);
  await page.evaluate(() => window.__bt.showTab('memo')); await wait(300);
  await page.waitForFunction(() => document.querySelectorAll('#gm-an-mem .an-pv').length === 3, { timeout: 15000 });
  check(await arrows('#gm-board') === 3, 'three lines: three arrows', (await anState('#gm-an-mem')).out);
  await page.screenshot({ path: `${SHOTS}/an-mini3.png` });

  await page.click('#gm-restart'); await wait(300);
  check(await page.$eval('#gm-an-mem', (e) => e.hidden) && await arrows('#gm-board') === 0, 'Start again closes it');
} else console.log('SKIP miniatures (parked)');

check(!errors.length, 'no page errors', errors.join(' | '));
await b.close();
console.log(failures ? `${failures} FAILED` : 'all analysis tests passed');
process.exit(failures ? 1 : 0);
