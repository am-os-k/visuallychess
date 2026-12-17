// December 2026 follow-ups: arrowheads on every board (each board has its own marker ids), the Games
// mode picker on the main view, the filter tag in Tactics/Opening, the Stats overview, the ? of the
// page guides (which replaced the first-open tips). Needs dist/ served on :8765.   node test-followups.mjs
import puppeteer from 'puppeteer-core';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (ok, what, extra = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${extra ? ' ' + extra : ''}`); if (!ok) fails++; };
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage();
await page.setViewport({ width: 1280, height: 900 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
const tap = (sel) => page.$eval(sel, (e) => e.click());
const shown = (sel) => page.$eval(sel, (e) => !e.hidden && e.offsetParent !== null);

// --- the page guides replaced the first-open tips: a ? per page opens its own guide (a test browser
// gets none by itself: test-guide.mjs)
const guideTitle = () => page.$eval('#guide-pop', (e) => (e.hidden ? '' : document.getElementById('guide-title').textContent));
await page.click('[data-tab=train]'); await wait(300);
check(await page.evaluate(() => !document.querySelector('.hint, [data-hint]')), 'tips: gone');
check(await guideTitle() === '', 'guide: none by itself in a test browser');
await page.click('#pane-train .guide-btn'); await wait(100);
check(await guideTitle() === 'Visualisation tactics', 'guide: the ? on Tactics');
await page.click('#guide-ok'); await wait(100);
await page.$eval('#vis-menu [data-go=opening]', (e) => e.click()); await wait(300);
await page.click('#pane-train .guide-btn'); await wait(100);
check(await guideTitle() === 'Opening visualisation', 'guide: Opening has its own');
await page.click('#guide-ok'); await wait(100);
await page.click('[data-tab=train]'); await wait(300);

// --- filter tag: hidden without filters, "themes" with a theme filter, opens the settings there
check(await page.$eval('#filt-tag', (e) => e.hidden), 'filter tag: hidden without a filter');
await page.evaluate(() => window.__bt.tune('train')); await wait(200);
await page.evaluate(() => { document.getElementById('fold-themes').open = true; }); await wait(100);
await tap('#set-themes button'); await wait(300);
await page.evaluate(() => document.querySelector('[data-tune-done=train]').click()); await wait(200);
check(await shown('#filt-tag') && /themes/.test(await page.$eval('#filt-tag', (e) => e.textContent)), 'filter tag: shown with a theme filter',
  await page.$eval('#filt-tag', (e) => e.textContent));
await page.evaluate(() => { document.getElementById('fold-themes').open = false; });
await tap('#filt-tag'); await wait(200);
check(await page.$eval('#pane-train', (e) => e.classList.contains('tuning')) && await page.$eval('#fold-themes', (e) => e.open), 'filter tag: opens the settings at the themes');
await page.evaluate(() => document.querySelector('[data-tune-done=train]').click()); await wait(200);
await page.$eval('#vis-menu [data-go=opening]', (e) => e.click()); await wait(300);
check(await page.$eval('#filt-tag', (e) => e.hidden), 'filter tag: Opening has its own filters (none here)');
await page.click('[data-tab=train]'); await wait(300);

// --- Games: the mode picker on the main view, not in the settings; hidden during a game
await page.click('[data-tab=games]'); await wait(300);
check(await shown('#pl-view-row') && !(await page.$eval('#ss-games', (e) => !!e.querySelector('#pl-view'))), 'games: mode picker on the main view, not in Settings');
check(await page.$eval('#pl-view [aria-pressed=true]', (e) => e.dataset.v) === 'blind', 'games: Hidden pieces by default');
await page.evaluate(() => window.__bt.tune('games')); await wait(200);
check(await shown('#pl-lm-set') && await shown('#pl-arrow-row'), 'games settings: legal-move and arrow options are always there');
await page.evaluate(() => document.querySelector('[data-tune-done=games]').click()); await wait(200);
await tap('#pl-view [data-v=round]'); await wait(100);
check(/stone/.test(await page.$eval('#pl-view-note', (e) => e.textContent)) && /round pieces/.test(await page.$eval('#pl-track', (e) => e.textContent)), 'games: picking a mode on the main view');

// --- arrowheads: an endgame (arrow on its board), then a game with Stockfish arrows
await tap('#pl-view [data-v=blind]'); await tap('#pl-color [data-v=black]');
await page.click('[data-tab=endgames]'); await wait(400);
await page.evaluate(() => document.querySelector('#eg-mode [data-v=blind]')?.click()); await wait(200);
await page.evaluate(() => { window.__bt.tune('endgames', false); window.__bt.egNew(); });
await page.waitForFunction(() => window.__bt.eg && !window.__bt.eg.thinking, { timeout: 20000 }); await wait(400);
check(await page.$$eval('#eg-board svg.cg-shapes line', (l) => l.length) === 1, 'endgame: its arrow is drawn');
await page.click('[data-tab=games]'); await wait(300);
await page.click('#pl-new');
await page.waitForFunction(() => window.__bt.pl && !window.__bt.pl.done, { timeout: 120000 });
check(!(await shown('#pl-view-row')), 'games: no mode picker during a game');
const myTurn = (n) => page.waitForFunction((k) => window.__bt.pl.san.length === k && !window.__bt.pl.thinking, { timeout: 30000 }, n);
const typeMove = async () => { const s = await page.evaluate(() => window.__bt.pl.ch.moves()[0]); await page.type('#pl-move', s); await page.keyboard.press('Enter'); };
await myTurn(1); await typeMove(); await myTurn(3); await typeMove(); await myTurn(5);
await page.click('#pl-resign'); await wait(400);
check(await page.evaluate(() => window.__bt.progress.maia.games.at(-1).rated), 'games: a rated game (for the overview)');
check(await shown('#pl-view-row'), 'games: the mode picker is back after the game');
await page.evaluate(() => { const x = [...document.querySelectorAll('.an-on')].find((e) => e.offsetParent); if (x && !x.checked) x.click(); });
await page.waitForFunction(() => document.querySelectorAll('#pl-board svg.cg-shapes line').length > 0, { timeout: 20000 });
const heads = await page.evaluate(() => [...document.querySelectorAll('#pl-board svg.cg-shapes line')].map((l) => {
  const id = /url\(#(.+)\)/.exec(l.getAttribute('marker-end'))[1];
  return document.getElementById(id)?.closest('.cg-wrap')?.id;
}));
check(heads.length && heads.every((x) => x === 'pl-board'), 'arrowheads: every Stockfish arrow takes its head from its own board', heads.join());
const ids = await page.$$eval('marker', (ms) => ms.map((m) => m.id));
check(new Set(ids).size === ids.length, 'arrowheads: no marker id twice on the page', ids.join());

// --- Stats overview
await page.click('[data-tab=stats]'); await wait(400);
const sum = await page.$eval('#st-sum-list', (e) => e.textContent);
check(/Today/.test(sum) && /1 game vs Maia/.test(sum), 'stats overview: today', sum.slice(0, 80));
check(/Maia, hidden pieces \d+/.test(sum), 'stats overview: the rating played this week with its change', sum);
check(/No 1:00 drill runs yet/.test(sum), 'stats overview: drills (none yet)');
await page.click('#pane-stats .guide-btn'); await wait(100);
check(await guideTitle() === 'Stats', 'guide: Stats has one');
await page.click('#guide-ok'); await wait(100);

// tips closed stay closed after a reload; the others are still there
await page.reload({ waitUntil: 'networkidle0' }); await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
await page.evaluate(() => window.__bt.showTab('train')); await wait(300);
check(await guideTitle() === '', 'guide: still none by itself after a reload');
check(await page.$eval('#filt-tag', (e) => !e.hidden), 'filter tag: still there after a reload');

check(!errors.length, 'no page errors', errors.join(' | '));
await b.close();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
