// The first time dragging is switched on, on a touch screen, a note says the board then doesn't
// scroll and a swipe on it is a move (a miss in puzzles). Once only; never with a mouse.
// Also: with dragging on, a swipe on the hidden board doesn't scroll the page.
// Needs dist/ served on :8765.   node test-dragwarn.mjs
import puppeteer from 'puppeteer-core';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const errors = [];
async function open(touch, tab = 'settings', settings = null) {
  const ctx = await b.createBrowserContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewport(touch ? { width: 390, height: 700, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { width: 1280, height: 860 });
  await page.evaluateOnNewDocument((t, st) => { try { if (!localStorage.getItem('bt.v1.tab')) localStorage.setItem('bt.v1.tab', t);
    if (st && !localStorage.getItem('bt.v1.settings')) localStorage.setItem('bt.v1.settings', st); } catch { /* */ } }, tab, settings && JSON.stringify(settings));
  await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__bt);
  await wait(300);
  return page;
}
const popShown = (page) => page.$eval('#drag-pop', (e) => !e.hidden && e.getBoundingClientRect().height > 0);
const toggle = async (page) => { await page.$eval('#set-drag', (e) => e.click()); await wait(150); };
const dragOn = (page) => page.$eval('#set-drag', (e) => e.checked);
const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.settings') || '{}'));

// ---- phone
let page = await open(true);
check(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), 'phone emulation: coarse pointer');
check(!(await dragOn(page)) && !(await popShown(page)), 'dragging off by default, no note on opening Settings');
await toggle(page);
check(await dragOn(page) && await popShown(page), 'switching it on: the note appears');
const txt = await page.$eval('#drag-pop-text', (e) => e.textContent);
check(/scroll/.test(txt) && /miss/.test(txt), 'the note mentions scrolling and a miss', txt);
await page.click('#drag-pop-ok'); await wait(150);
check(!(await popShown(page)) && await dragOn(page), '"Got it" closes it, dragging stays on');
check((await saved(page)).dragWarned === true, 'remembered (dragWarned)');
await toggle(page); await toggle(page);
check(await dragOn(page) && !(await popShown(page)), 'second time on: no note');
// after a reload too
await page.reload({ waitUntil: 'networkidle0' }); await wait(300);
await toggle(page); await toggle(page);
check(await dragOn(page) && !(await popShown(page)), 'after a reload: still no note');

// "Switch dragging off" and Esc, on a fresh phone
page = await open(true);
await toggle(page);
check(await popShown(page), 'fresh phone: note again');
await page.click('#drag-pop-off'); await wait(150);
check(!(await popShown(page)) && !(await dragOn(page)) && (await saved(page)).dragMoves === false, '"Switch dragging off" turns it off');
page = await open(true);
await toggle(page);
await page.keyboard.press('Escape'); await wait(150);
check(!(await popShown(page)) && await dragOn(page), 'Esc closes it');

// ---- desktop (mouse): never
page = await open(false);
await toggle(page);
check(await dragOn(page) && !(await popShown(page)), 'desktop: no note');

// ---- the hidden board with dragging on: a swipe doesn't scroll the page
page = await open(true, 'train', { dragMoves: true });
await page.waitForFunction(() => window.__bt.cur);
check(await page.$eval('#board cg-board', (e) => getComputedStyle(e).touchAction) === 'none', 'hidden board: touch-action none (no scrolling from the board)');
const box = await (await page.$('#board cg-board')).boundingBox();
await page.evaluate(() => window.scrollTo(0, 0));
const x = box.x + box.width / 2, y = box.y + box.height * 0.8;
await page.touchscreen.touchStart(x, y);
for (let i = 1; i <= 6; i++) { await page.touchscreen.touchMove(x, y - i * 25); await wait(8); }
await page.touchscreen.touchEnd(); await wait(300);
check(await page.evaluate(() => Math.round(scrollY)) === 0, 'a swipe on the board does not scroll the page');

check(!errors.length, 'no page errors', errors.slice(0, 3).join(' | '));
await b.close();
console.log(failures ? `${failures} FAILED` : 'all drag-note tests passed');
process.exit(failures ? 1 : 0);
