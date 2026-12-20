// A first visit (nothing of the site saved in this browser yet) starts with moving pieces by
// clicking two squares, and by dragging too where there's no touch screen. Saved at once, without
// the settings time. Browsers that have visited before keep their settings (or the old defaults:
// both off), whatever they saved. A first visit also starts with the easiest puzzles: 2 hidden plies
// in Visualisation tactics and games of 5–6 plies (White and Black combined) in Opening
// visualisation; returning browsers keep 6 hidden plies and 12-ply games.
// Needs dist/ served on :8765.   node test-firstvisit.mjs
import puppeteer from 'puppeteer-core';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
// headless Chrome here has no input devices (pointer: none); this one has a computer's mouse
// (Blink's pointer type fine = 4, hover = 2)
const bm = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new',
  args: ['--no-sandbox', '--blink-settings=primaryPointerType=4,availablePointerTypes=4,primaryHoverType=2,availableHoverTypes=2'] });
const errors = [];
const PHONE = { width: 390, height: 700, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const TABLET = { width: 1024, height: 1366, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const TOUCH_LAPTOP = { width: 1280, height: 860, hasTouch: true };
const DESK = { width: 1280, height: 860 };
// before: localStorage entries to put in place before the first load (a returning browser)
async function open(vp, before = {}, mouse = !vp.hasTouch) {
  const ctx = await (mouse ? bm : b).createBrowserContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewport(vp);
  await page.evaluateOnNewDocument((st) => { try {
    if (!localStorage.getItem('bt.v1.tab')) localStorage.setItem('bt.v1.tab', 'train');
    if (!sessionStorage.getItem('seeded')) { for (const [k, v] of Object.entries(st)) localStorage.setItem(k, v); sessionStorage.setItem('seeded', '1'); }
  } catch { /* */ } }, before);
  await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__bt && window.__bt.cur && !window.__bt.cur.busy);
  await wait(200);
  return page;
}
const state = (page) => page.evaluate(() => {
  const s = JSON.parse(localStorage.getItem('bt.v1.settings') || 'null');
  const m = JSON.parse(localStorage.getItem('bt.v1.meta') || 'null');
  const st = window.__bt.board.state;
  return { s: s && { drag: s.dragMoves, click: s.clickMoves, plies: s.plies, opBin: s.opBin, opPairs: s.opPairs }, settingsAt: m?.settingsAt,
    N: window.__bt.cur?.N,
    drag: st.draggable.enabled, click: st.selectable.enabled,
    touch: getComputedStyle(document.querySelector('#board cg-board')).touchAction };
});
const boxes = async (page) => {
  await page.click('[data-tab=settings]'); await wait(150);
  const r = await page.evaluate(() => ({ drag: document.querySelector('#set-drag').checked, click: document.querySelector('#set-click').checked }));
  await page.click('[data-tab=train]'); await wait(150);
  return r;
};

// ---- first visit on a phone: clicking on, dragging off, the page still scrolls over the board
let page = await open(PHONE);
let s = await state(page);
check(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), 'phone emulation: coarse pointer');
check(s.s && s.s.click === true && s.s.drag === false, 'phone, first visit: saved with clicking on, dragging off', JSON.stringify(s));
check(s.click && !s.drag, 'phone, first visit: the puzzle board takes two clicks, no dragging', JSON.stringify(s));
check(s.touch !== 'none', 'phone, first visit: the page can scroll over the board', s.touch);
check(!s.settingsAt, 'first visit: saved without the settings time (a backup\'s settings still count as newer)', String(s.settingsAt));
let x = await boxes(page);
check(x.click && !x.drag, 'phone, first visit: Settings shows clicking on, dragging off', JSON.stringify(x));
check(await page.$eval('#drag-pop', (e) => e.hidden), 'phone, first visit: no dragging note');
check(s.s?.plies === 2 && s.s?.opBin === 5 && s.s?.opPairs === true, 'phone, first visit: saved with 2 hidden plies and 5–6 ply openings', JSON.stringify(s.s));
check(s.N === 2, 'phone, first visit: the first Visualisation tactics puzzle hides 2 plies', String(s.N));
// two taps play the first move of the solution on the board
const sq = (sel, k) => page.evaluate((sel, k) => {
  const w = document.querySelector(sel);
  w.scrollIntoView({ block: 'nearest' });
  const r = w.querySelector('cg-board').getBoundingClientRect();
  const white = !w.classList.contains('orientation-black');
  const f = 'abcdefgh'.indexOf(k[0]), n = Number(k[1]) - 1;
  const col = white ? f : 7 - f, row = white ? 7 - n : n;
  return { x: r.left + (col + 0.5) * r.width / 8, y: r.top + (row + 0.5) * r.height / 8 };
}, sel, k);
const first = await page.evaluate(() => { const c = window.__bt.cur; const m = c.ch.move(c.p.solution[c.step]); c.ch.undo(); return { from: m.from, to: m.to, step: c.step }; });
for (const k of [first.from, first.to]) { const p = await sq('#board', k); await page.touchscreen.tap(p.x, p.y); await wait(120); }
await wait(600);
const after = await page.evaluate(() => ({ step: window.__bt.cur.step, failed: window.__bt.cur.failed }));
check(after.step > first.step && !after.failed, 'phone, first visit: two taps play the right move', JSON.stringify({ first, after }));
// the Visualisation tactics settings show 2 plies; Opening visualisation plays 5–6 ply games
const tune = await page.evaluate(async () => { window.__bt.tune('train', true); await new Promise((r) => setTimeout(r, 150));
  const v = document.querySelector('#set-plies-val').textContent; window.__bt.tune('train', false); return v; });
check(/^2\b/.test(tune), 'phone, first visit: Visualisation tactics settings show 2 hidden plies', tune);
await page.$eval('#vis-menu [data-go=opening]', (e) => e.click()); await wait(400);
await page.waitForFunction(() => window.__bt.cur && !window.__bt.cur.busy && window.__bt.tab === 'opening', { timeout: 15000 }).catch(() => {});
const op = await page.evaluate(() => ({ tab: window.__bt.tab, ply: window.__bt.cur?.p?.ply, pairs: document.querySelector('#op-pairs').checked, val: document.querySelector('#op-plies-val').textContent }));
check(op.tab === 'opening' && (op.ply === 5 || op.ply === 6), 'phone, first visit: the first opening puzzle is a 5- or 6-ply game', JSON.stringify(op));
check(op.pairs && /5–6/.test(op.val), 'phone, first visit: Opening settings show 5–6 plies, White and Black combined', JSON.stringify(op));

// ---- a tablet and a touch laptop: dragging off too
page = await open(TABLET);
s = await state(page);
check(s.s?.click === true && s.s?.drag === false && !s.drag, 'tablet, first visit: clicking on, dragging off', JSON.stringify(s));
page = await open(TOUCH_LAPTOP);
s = await state(page);
check(await page.evaluate(() => navigator.maxTouchPoints > 0), 'touch laptop emulation: touch points');
check(s.s?.click === true && s.s?.drag === false && !s.drag, 'touch laptop, first visit: clicking on, dragging off', JSON.stringify(s));

// ---- first visit on a computer without a touch screen: both on
page = await open(DESK);
s = await state(page);
check(await page.evaluate(() => matchMedia('(pointer: fine)').matches && !matchMedia('(any-pointer: coarse)').matches && navigator.maxTouchPoints === 0), 'desktop emulation: mouse only');
check(s.s?.click === true && s.s?.drag === true, 'desktop, first visit: saved with clicking and dragging on', JSON.stringify(s));
check(s.click && s.drag, 'desktop, first visit: the puzzle board takes both', JSON.stringify(s));
x = await boxes(page);
check(x.click && x.drag, 'desktop, first visit: Settings shows both on', JSON.stringify(x));
// the second visit doesn't start over: a choice made after the first one stays
await page.click('[data-tab=settings]'); await wait(150);
await page.click('#set-click'); await page.click('#set-drag'); await wait(150);
await page.click('[data-tab=train]'); await wait(150);
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && window.__bt.cur); await wait(200);
s = await state(page);
check(s.s?.click === false && s.s?.drag === false && !s.click && !s.drag, 'desktop: switched off after the first visit, still off after a reload', JSON.stringify(s));

// a browser that can't tell what it's pointing with (here: no pointer at all): dragging stays off
page = await open(DESK, {}, false);
s = await state(page);
check(await page.evaluate(() => !matchMedia('(pointer: fine)').matches), 'no pointer emulation: pointer not fine');
check(s.s?.click === true && s.s?.drag === false, 'unknown pointer, first visit: clicking on, dragging off', JSON.stringify(s));

// ---- browsers that visited before keep what they had
page = await open(DESK, { 'bt.v1.settings': JSON.stringify({ dragMoves: false, clickMoves: false, board: 'blue' }) });
s = await state(page);
check(s.s?.click === false && s.s?.drag === false && !s.click && !s.drag, 'saved settings with both off: unchanged', JSON.stringify(s));
page = await open(PHONE, { 'bt.v1.settings': JSON.stringify({ dragMoves: true, clickMoves: false }) });
s = await state(page);
check(s.s?.click === false && s.s?.drag === true && s.drag && !s.click, 'saved settings (phone, dragging only): unchanged', JSON.stringify(s));
page = await open(DESK, { 'bt.v1.settings': JSON.stringify({ board: 'green' }) });
s = await state(page);
check(s.s?.click === undefined && s.s?.drag === undefined && !s.click && !s.drag, 'saved settings without these two: still both off, nothing written', JSON.stringify(s));
check(s.s?.plies === undefined && s.s?.opBin === undefined && s.N === 6, 'saved settings without plies: still 6 hidden plies, nothing written', JSON.stringify(s));
page = await open(DESK, { 'bt.v1.meta': JSON.stringify({ device: { id: 'x', created: 1 }, backup: null, settingsAt: 0 }) });
s = await state(page);
check(s.s === null && !s.click && !s.drag, 'visited before, nothing saved but the device id: both off, nothing written', JSON.stringify(s));
check(s.N === 6, 'visited before, nothing saved but the device id: still 6 hidden plies', String(s.N));
page = await open(DESK, { 'bt.v1.progress': JSON.stringify({ v: 2, attempts: [] }) });
s = await state(page);
check(s.s === null && !s.click && !s.drag, 'progress but no settings: both off, nothing written', JSON.stringify(s));

check(!errors.length, 'no page errors', errors.slice(0, 3).join(' | '));
await b.close(); await bm.close();
console.log(failures ? `\n${failures} FAILED` : '\nALL PASS');
process.exit(failures ? 1 : 0);
