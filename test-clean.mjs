// December 2026 clean-up: home page on a first visit, then the page used last; about page only from
// home; no board on home / about / stats / settings; each section's settings behind its icon; no
// instruction line and no game info while solving (unless switched on); hand-drawn arrows go away
// with a left click anywhere.   Needs dist/ on :8765.   node test-clean.mjs
import puppeteer from 'puppeteer-core';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage(); await page.setViewport({ width: 1280, height: 900 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const ready = () => page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()), { timeout: 60000 });
const shown = (sel) => page.$eval(sel, (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length)).catch(() => false);

// first visit: home, no board
await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' }); await ready();
check(await page.evaluate(() => window.__bt.tab) === 'home' && await shown('#pane-home') && !(await shown('#board')), 'first visit: home page, no board');
check(!(await page.$$eval('.tabs [data-tab=about]', (x) => x.length)), 'about is not in the menu');
await page.click('#pane-home [data-go=about]'); await wait(200);
const about = await page.evaluate(() => ({ tab: window.__bt.tab, links: [...document.querySelectorAll('#pane-about a')].map((a) => [a.textContent, a.href, a.target, a.rel]) }));
check(about.tab === 'about' && about.links.length >= 9 && about.links.every(([, h, t, r]) => /^https:/.test(h) && t === '_blank' && /noreferrer/.test(r)), 'about page: links open in a new tab without a referrer', JSON.stringify(about.links.map((l) => l[0])));
check(['Perpetual Chess', 'Listudy', 'Claude', 'Lichess', 'GitHub', 'statichost'].every((w) => about.links.some(([t]) => t.includes(w))), 'about page names podcast, Listudy, Claude, Lichess, GitHub, statichost');
await page.click('#pane-about [data-go=home]'); await wait(200);
await page.click('#pane-home [data-go=train]'); await wait(500);
check(await page.evaluate(() => window.__bt.tab) === 'train' && await shown('#board'), 'home card leads to Tactics, with the board');

// reopening: the page used last
await page.reload({ waitUntil: 'networkidle0' }); await ready();
check(await page.evaluate(() => window.__bt.tab) === 'train', 'reload: back on Tactics');
for (const t of ['stats', 'settings']) {
  await page.click(`[data-tab=${t}]`); await wait(300);
  check(!(await shown('#board')) && !(await shown('#eg-board')) && !(await shown('#pl-board')), `${t}: no board`);
}
check(!(await shown('#set-plies')) && !(await shown('#op-view-seg')) && !(await shown('#eb-level')) && await shown('#set-drag'), 'settings page: general settings only');
await page.$eval('#vis-menu [data-go=opening]', (e) => e.click()); await wait(400);
await page.reload({ waitUntil: 'networkidle0' }); await ready();
check(await page.evaluate(() => window.__bt.tab) === 'opening' && await page.evaluate(() => window.__bt.cur.mode) === 'opening', 'reload: back on Opening with an opening puzzle');

// solving: no instruction line, no info; the move box names the side
await page.click('[data-tab=train]'); await wait(400);
const pz = await page.evaluate(() => ({ status: document.getElementById('status').textContent, info: document.getElementById('info').hidden,
  ph: document.getElementById('move-in').placeholder, color: window.__bt.cur.p.color }));
check(!pz.status && pz.info && pz.ph.startsWith(pz.color === 'white' ? 'White to move' : 'Black to move'), 'tactics: no instruction, no info, side in the move box', JSON.stringify(pz));
await page.click('.tune[data-tune=train]'); await wait(200);
check(await shown('#ss-tactics') && !(await shown('#ss-opening')) && !(await shown('#move-form')) && !(await shown('#set-close')), 'tactics settings: shown instead of the move box; no close-ratings filter');
await page.click('#set-info'); await wait(100);
await page.click('.tune[data-tune=train]'); await wait(200);
const inf = await page.evaluate(() => ({ hidden: document.getElementById('info').hidden, text: document.getElementById('info').textContent }));
check(!inf.hidden && /Players/.test(inf.text) && /appear once you finish/.test(inf.text), 'game info switched on: shown while solving', inf.text.slice(0, 80));
await page.click('#btn-solution'); await wait(300);
check(/rating \d+/.test(await page.$eval('#info', (e) => e.textContent)), 'after the puzzle: puzzle info');
await page.evaluate(() => { document.getElementById('set-info').click(); }); await wait(100);
await page.click('#btn-next'); await wait(300);
check(await page.$eval('#info', (e) => e.hidden), 'switched off again: no info on the next puzzle');
// opening settings are separate
await page.$eval('#vis-menu [data-go=opening]', (e) => e.click()); await wait(400);
await page.click('.tune[data-tune=train]'); await wait(200);
check(await shown('#ss-opening') && !(await shown('#ss-tactics')) && await page.$eval('.tune[data-tune=train]', (e) => e.getAttribute('aria-label')) === 'Opening settings', 'opening settings on the Opening tab');
await page.select('#op-diff', '300'); await wait(200);
const os = await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.settings')));
check(os.opDiff === '300' && os.diff === '0', 'opening difficulty is its own setting', JSON.stringify({ opDiff: os.opDiff, diff: os.diff }));
await page.select('#op-diff', '0'); await wait(200);
await page.click('[data-tab=train]'); await wait(300);
check(!(await shown('#ss-train')), 'leaving a section closes its settings');

// arrows: drawn with the right button, gone after a left click anywhere
const sq = async (sel, f, r) => { const bb = await (await page.$(`${sel} cg-board`)).boundingBox(); const w = bb.width / 8; const o = await page.evaluate((s) => window.__bt.board.state.orientation, sel);
  const x = o === 'white' ? f : 7 - f, y = o === 'white' ? 7 - r : r; return [bb.x + (x + 0.5) * w, bb.y + (y + 0.5) * w]; };
await page.click('#btn-solution'); await wait(300);   // the analysis board after a puzzle allows drawing
await page.evaluate(() => window.__bt.board.set({ drawable: { enabled: true } }));
const [x1, y1] = await sq('#board', 4, 1), [x2, y2] = await sq('#board', 4, 3);
await page.mouse.move(x1, y1); await page.mouse.down({ button: 'right' }); await page.mouse.move(x2, y2, { steps: 5 }); await page.mouse.up({ button: 'right' }); await wait(100);
const n1 = await page.evaluate(() => window.__bt.board.state.drawable.shapes.length);
await page.click('#r-val'); await wait(100);
const n2 = await page.evaluate(() => window.__bt.board.state.drawable.shapes.length);
check(n1 === 1 && n2 === 0, 'a right-drawn arrow goes away with a left click outside the board', `${n1} → ${n2}`);

// endgame: a position is ready; info off; the head names the difficulty; settings: drill starts at once
await page.click('[data-tab=endgames]'); await page.waitForFunction(() => window.__bt.eg && !window.__bt.eg.thinking, { timeout: 30000 });
check(!(await page.$eval('#eg-info', (e) => e.textContent.trim())) && /Easy/.test(await page.$eval('#eg-head', (e) => e.textContent)), 'endgame: position ready, no info, top line "Easy"');
await page.click('.tune[data-tune=endgames]'); await wait(200);
check(await page.$$eval('#eb-level option', (o) => o.map((x) => x.textContent).join(' | ')) === 'Easy: +8 or more, or mate | Medium: +4 to +8 | Hard: +2 to +4 | Custom', 'difficulty bands');
check(!(await shown('#eb-lo')), 'advantage inputs only for Custom');
await page.select('#eb-level', 'custom'); await wait(100);
check(await shown('#eb-lo'), 'Custom shows the advantage inputs');
await page.select('#eb-level', 'easy'); await wait(600);
const p0 = await page.evaluate(() => window.__bt.eg.pos.eval);
check(p0 >= 8, 'easy: +8 or more (or mate)', String(p0));
await page.click('[data-drill=KQK]');
await page.waitForFunction(() => window.__bt.eg?.pos.drill === 'KQK', { timeout: 30000 });
check(!(await shown('#ss-endgames')) && /Drill: King \+ queen/.test(await page.$eval('#eg-head', (e) => e.textContent)), 'drill starts from the settings, which close');

// phone: settings take the place of the board too
await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true }); await wait(300);
await page.click('.tune[data-tune=endgames]'); await wait(200);
check(!(await shown('#eg-board')) && await shown('#ss-endgames'), 'phone: settings without the board');
await page.click('[data-tune-done=endgames]'); await wait(200);
check(await shown('#eg-board'), 'phone: Done brings the board back');
check(errors.length === 0, 'no page errors', errors.join(' | '));
await b.close();
console.log(failures ? `${failures} failure(s)` : 'all clean-up tests passed');
process.exit(failures ? 1 : 0);
