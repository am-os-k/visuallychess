// Stats and Settings icons as toggles (main.js showTab/goBack): pressing the icon of the open page
// again goes back to the page you came from as you left it (an open memorised game at the same
// move, open section settings, the same puzzle, how far down you were), Stats and Settings stack
// like a back button, any other page forgets the trail, the page names survive a reload, and with
// nothing to go back to the icon goes Home. Phone size too: the top bar stays put.
// Needs dist/ served on :8765.   node test-toggle.mjs
import puppeteer from 'puppeteer-core';

const URL = 'http://localhost:8765/';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };

const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const errors = [];
const ctx = await b.createBrowserContext();
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error' && !/favicon|ERR_FAILED|status of 404/.test(m.text())) errors.push(m.text()); });
await page.evaluateOnNewDocument(() => { try { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('bt.v1.tab', 'train'); sessionStorage.setItem('seeded', '1'); } } catch { /* */ } });
await page.setViewport({ width: 1280, height: 900 });
await page.goto(URL, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));

const tab = () => page.evaluate(() => window.__bt.tab);
const icon = async (t) => { await page.click(`.tabs [data-tab="${t}"]`); await wait(350); };
const memo = () => page.evaluate(() => { const s = window.__bt.memo; return { view: s.view, id: s.game?.id }; });
const pos = () => page.$eval('#gm-pos', (e) => e.textContent);
const label = (t) => page.$eval(`.tabs [data-tab="${t}"]`, (e) => `${e.title}|${e.getAttribute('aria-label')}`);

// an open memorised game, 4 moves in
await page.evaluate(() => window.__bt.showTab('memo')); await wait(400);
await page.click('#mm-folders [data-folder=main]'); await wait(300);
await page.click('#mm-learn .gm-row[data-id="r-ti-tartakower-1910"]'); await wait(400);
for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
await wait(250);
const before = await pos();

await icon('settings');
check(await tab() === 'settings', 'Settings opens');
check(await label('settings') === 'Close settings|Close settings' && await label('stats') === 'Stats|Stats', 'its icon now says Close settings', await label('settings'));
await icon('settings');
const m1 = await memo();
check(await tab() === 'memo' && m1.view === 'game' && m1.id === 'r-ti-tartakower-1910', 'Settings again: back to the open game', JSON.stringify(m1));
check(await pos() === before && before.startsWith('4 /'), 'at the same move', `${before} -> ${await pos()}`);
check(await label('settings') === 'Settings|Settings', 'icon says Settings again');

// Stats the same way
await icon('stats');
check(await tab() === 'stats' && await label('stats') === 'Close stats|Close stats', 'Stats opens, its icon says Close stats');
await icon('stats');
check(await tab() === 'memo' && (await memo()).view === 'game' && await pos() === before, 'Stats again: back to the open game');

// they stack: game → Stats → Settings, Settings → Stats, Stats → game
await icon('stats'); await icon('settings');
await icon('settings');
check(await tab() === 'stats', 'game → Stats → Settings: Settings again goes back to Stats');
await icon('stats');
check(await tab() === 'memo' && await pos() === before, 'then Stats again goes back to the game');
// game → Stats → Settings → Stats (forward): Stats again still goes to the game, no ping-pong
await icon('stats'); await icon('settings'); await icon('stats');
check(await tab() === 'stats', 'Settings → Stats icon: Stats');
await icon('stats');
check(await tab() === 'memo', 'Stats again: back to the game, not to Settings');
// game → Settings → Stats → Stats → Settings → Settings
await icon('settings'); await icon('stats'); await icon('stats');
check(await tab() === 'settings', 'game → Settings → Stats: Stats again goes back to Settings');
await icon('settings');
check(await tab() === 'memo', 'then Settings again goes back to the game');

// the app reopens on Settings after a reload and still knows the page under it
await icon('settings');
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && window.__bt.tab);
check(await tab() === 'settings', 'reload: reopens on Settings');
await icon('settings');
check(await tab() === 'memo', 'Settings again after a reload: Memorisation');

// another page forgets the trail
await icon('settings');
await page.click('.tabs [data-tab="train"]'); await wait(400);
await page.waitForFunction(() => window.__bt.cur);
const pid = await page.evaluate(() => window.__bt.cur.p.id);
await icon('stats'); await icon('stats');
check(await tab() === 'train', 'Tactics → Stats → Stats: back to Tactics (Memorisation forgotten)');
check(await page.evaluate(() => window.__bt.cur.p.id) === pid, 'the same puzzle');

// open section settings stay open
await page.click('.tune[data-tune=train]'); await wait(250);
check(await page.$eval('.tune[data-tune=train]', (e) => e.getAttribute('aria-expanded')) === 'true', 'Tactics settings open');
await icon('settings');
check(await page.$eval('.tune[data-tune=train]', (e) => e.getAttribute('aria-expanded')) === 'false', 'closed while on Settings');
await icon('settings');
check(await tab() === 'train' && await page.$eval('.tune[data-tune=train]', (e) => e.getAttribute('aria-expanded')) === 'true' && await page.$eval('#ss-tactics', (e) => !e.hidden),
  'Settings again: Tactics with its settings open again');
await page.click('.tune[data-tune=train]'); await wait(200);

// how far down you were
await icon('settings');
await page.evaluate(() => window.scrollTo(0, 700)); await wait(200);
const y0 = await page.evaluate(() => window.scrollY);
await icon('stats');
check(await page.evaluate(() => window.scrollY) === 0, 'Stats opens at the top');
await icon('stats');
const y1 = await page.evaluate(() => window.scrollY);
check(y0 > 300 && Math.abs(y1 - y0) <= 2, 'back on Settings where you were', `${y0} -> ${y1}`);

// nothing to go back to: Home
await page.evaluate(() => { localStorage.removeItem('bt.v1.back'); localStorage.setItem('bt.v1.tab', 'settings'); });
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && window.__bt.tab);
await icon('settings');
check(await tab() === 'home', 'nothing to go back to: Home');
// a garbled trail is ignored
await page.evaluate(() => { localStorage.setItem('bt.v1.back', '{oops'); localStorage.setItem('bt.v1.tab', 'stats'); });
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && window.__bt.tab);
await icon('stats');
check(await tab() === 'home', 'garbled trail: Home, no error');

// phone: back to where you were, the top bar stays
await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
await page.click('.tabs [data-tab="endgames"]'); await wait(400);
await icon('settings');
await page.evaluate(() => window.scrollTo(0, 1200)); await wait(200);
await page.evaluate(() => window.scrollTo(0, 1000)); await wait(200);   // scrolled up a bit: the bar is back
check(!(await page.$eval('.top', (e) => e.classList.contains('away'))), 'phone: top bar showing after scrolling up');
const p0 = await page.evaluate(() => window.scrollY);
await page.tap('.tabs [data-tab="stats"]'); await wait(350);
await page.tap('.tabs [data-tab="stats"]'); await wait(500);
const p1 = await page.evaluate(() => window.scrollY);
check(await tab() === 'settings' && Math.abs(p1 - p0) <= 2, 'phone: back on Settings where you were', `${p0} -> ${p1}`);
check(!(await page.$eval('.top', (e) => e.classList.contains('away'))), 'phone: the top bar stays');
await page.screenshot({ path: '/tmp/toggle-phone.png' });
await page.tap('.tabs [data-tab="settings"]'); await wait(400);
check(await tab() === 'endgames', 'phone: Settings again: back to Endgame');

check(!errors.length, 'no page errors', errors.join(' | '));
await b.close();
console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
process.exit(failures ? 1 : 0);
