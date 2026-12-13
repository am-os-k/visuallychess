// Arrows on boards that are hidden (another tab): no NaN drawing errors, and the arrows are back
// when the tab is shown again (src/board.js). Needs: cd dist && python3 -m http.server 8765
import puppeteer from 'puppeteer-core';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage();
await page.evaluateOnNewDocument(() => { try { localStorage.setItem('bt.v1.tab', 'train'); } catch { /* */ } });
await page.setViewport({ width: 1280, height: 900 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
let fails = 0;
const check = (ok, what, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${extra ? ' — ' + extra : ''}`); if (!ok) fails++; };
const lines = (id) => page.$$eval(`#${id} svg.cg-shapes line`, (ls) => ls.map((l) => l.getAttribute('x1')));

await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
await page.click('[data-tab=endgames]'); await wait(300);
// two moves each, so the opponent's last move is shown as an arrow on the blind board. A random
// endgame can still end within those moves (e.g. Stockfish's reply draws): then try another one.
for (let tries = 0; tries < 4; tries++) {
  await page.evaluate(() => { window.__bt.tune('endgames', false); window.__bt.egNew(); }); await wait(400);
  for (let i = 0; i < 2; i++) {
    // a move that doesn't end the game (the arrow is the opponent's reply)
    const san = await page.evaluate(() => { const g = window.__bt.eg, C = g.ch.constructor;
      const ms = g.ch.moves(); return ms.find((m) => { const c = new C(g.ch.fen()); c.move(m); return !c.isGameOver() && !/=/.test(m); }) || ms[0]; });
    await page.type('#eg-move', san); await page.keyboard.press('Enter');
    await page.waitForFunction((n) => window.__bt.eg.done || window.__bt.eg.san.length >= n, { timeout: 60000 }, 2 * (i + 1));
    if (await page.evaluate(() => window.__bt.eg.done)) break;
  }
  if (!(await page.evaluate(() => window.__bt.eg.done))) break;
}
await wait(400);
const before = await lines('eg-board');
check(before.length >= 1 && !before.includes('NaN'), 'opponent arrow shown', JSON.stringify(before));

// a new arrow arriving on a hidden board (as when an engine line arrives after you switched tabs)
// (the board's size is measured again while it is hidden, as after scrolling or resizing)
await page.evaluate(() => { const cg = window.__bt.board; cg.state.dom.bounds.clear(); cg.setAutoShapes([{ orig: 'a1', dest: 'a8', brush: 'green' }, { orig: 'h1', brush: 'red' }]); });
await wait(200);
await page.evaluate(() => { const cg = window.__bt.board; cg.state.dom.bounds.clear(); cg.set({ lastMove: ['e2', 'e4'] }); });
await wait(300);
check(await page.$eval('#board', (e) => e.offsetWidth === 0), 'tactics board hidden on the Endgame tab');
const tac = await lines('board');
check(!tac.includes('NaN'), 'arrow set on the hidden tactics board is not drawn with NaN', JSON.stringify(tac));

// hide the tab, then do what used to redraw the hidden board: settings changes, scrolling, resizing
await page.click('[data-tab=settings]'); await wait(200);
await page.select('#set-moverows', 'compact'); await wait(100);
await page.select('#set-moverows', 'pairs'); await wait(100);
await page.evaluate(() => { window.scrollTo(0, 400); document.dispatchEvent(new Event('scroll')); window.dispatchEvent(new Event('resize')); });
await page.setViewport({ width: 1100, height: 850 }); await wait(300);
const hidden = await lines('eg-board');
check(!hidden.includes('NaN'), 'no NaN arrows while hidden', JSON.stringify(hidden));

await page.click('[data-tab=endgames]'); await wait(500);
const after = await lines('eg-board');
check(after.length >= 1 && !after.includes('NaN'), 'arrow back after returning to the tab', JSON.stringify(after));

// tactics board: hide/show it too (opening "no board" mode hides it)
await page.click('[data-tab=train]'); await wait(300);
await page.click('[data-tab=stats]'); await wait(200);
await page.click('[data-tab=train]'); await wait(300);
const tacBack = await lines('board');
check(!tacBack.includes('NaN'), 'tactics board fine when shown again', JSON.stringify(tacBack));

check(errors.length === 0, 'no page errors', JSON.stringify(errors));
await b.close();
console.log(fails ? `${fails} FAILED` : 'all hidden-board tests passed');
process.exit(fails ? 1 : 0);
