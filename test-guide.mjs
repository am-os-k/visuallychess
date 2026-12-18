// Page guides (src/guide.js): a popup the first time a page opens in this browser (not Home, whose
// cards explain it, nor Settings, nor for someone logged in with Lichess), the ? on every page, "Don't show page guides", Settings → "Show the page guides
// again", the "Explanation" fold in each section's settings, and no old one-line tips.
// Browsers driven by test software get no guides by themselves (navigator.webdriver), so this test
// hides that flag to see what a visitor sees.
// Needs dist/ served on :8765.   node test-guide.mjs
import puppeteer from 'puppeteer-core';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const errors = [];
const PHONE = { width: 390, height: 700, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const DESK = { width: 1280, height: 860 };

let page2;
// before: localStorage entries put in place before the first load
async function open(vp, visitor = true, before = null) {
  const ctx = await b.createBrowserContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewport(vp);
  // stay off the network, like the sandbox: on GitHub a seeded (fake) Lichess login otherwise talks to
  // lichess.org and the sync server and the page never goes quiet
  await page.setRequestInterception(true);
  page.on('request', (req) => (new URL(req.url()).hostname === 'localhost' ? req.continue() : req.abort()));
  if (before) await page.evaluateOnNewDocument((st) => { if (!sessionStorage.getItem('seeded')) { for (const [k, v] of Object.entries(st)) localStorage.setItem(k, v); sessionStorage.setItem('seeded', '1'); } }, before);
  if (visitor) await page.evaluateOnNewDocument(() => { Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false, configurable: true }); });
  await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__bt && window.__bt.guide);
  await wait(200);
  return page;
}
const guide = (page) => page.evaluate(() => {
  const pop = document.getElementById('guide-pop');
  const s = JSON.parse(localStorage.getItem('bt.v1.settings') || 'null');
  return { open: !pop.hidden, title: document.getElementById('guide-title').textContent,
    off: !document.getElementById('guide-off').hidden, saved: s && s.guides, focus: document.activeElement?.id };
});
const go = async (page, tab) => { await page.evaluate((t) => window.__bt.showTab(t), tab); await wait(150); };
// the ? of the page on show
const askHelp = async (page) => {
  const sel = await page.evaluate(() => {
    const el = [...document.querySelectorAll('.guide-btn')].find((e) => e.offsetParent && e.getClientRects().length);
    if (!el) return null;
    el.setAttribute('data-t', '1');
    return '[data-t="1"]';
  });
  if (!sel) return false;
  await page.click(sel);
  await page.evaluate(() => document.querySelector('[data-t="1"]')?.removeAttribute('data-t'));
  await wait(100);
  return true;
};

// ---- a test browser (navigator.webdriver): no guide by itself, the ? still works
let page = await open(DESK, false);
check(!(await guide(page)).open, 'test browser: no guide by itself on Home');
check(await page.evaluate(() => document.querySelectorAll('.hint, .hint-x, [data-hint]').length === 0), 'the old one-line tips are gone');
await go(page, 'endgames');
check(!(await guide(page)).open, 'test browser: no guide by itself on Endgames');
check(await askHelp(page) && (await guide(page)).title === 'Endgames', 'test browser: the ? opens the guide');
await page.close();

// ---- a first visit (desktop)
page = await open(DESK);
let g = await guide(page);
check(!g.open, 'first visit: no guide on Home (its cards explain it)', JSON.stringify(g));
check(!(await askHelp(page)), 'Home has no ?');
check(await page.evaluate(() => !/New here/.test(document.getElementById('pane-home').textContent)), 'Home has no "New here?" link');

// a Home card: the page's own guide
await page.click('#pane-home [data-go="train"]'); await wait(300);
g = await guide(page);
check(g.open && g.title === 'Visualisation tactics', 'first time on Visualisation tactics: its guide', g.title);
check(g.focus === 'guide-ok', 'the focus is on Got it', g.focus);
check(g.off, '"Don\'t show page guides" is offered');
check(g.saved && g.saved.seen && g.saved.seen.train === 1, 'it is marked as seen', JSON.stringify(g.saved));
check(/\?/.test(await page.$eval('.guide-tip', (e) => e.textContent)), 'the popup says the ? shows it again');
check(await page.evaluate(() => /sliders|settings icon/.test(document.querySelector('#guide-body .guide-set')?.innerHTML || '')), 'it ends with a line on the page\'s settings');
// keys are for the popup only: Tab stays inside it, Enter presses Got it
await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
check(await page.evaluate(() => document.getElementById('guide-pop').contains(document.activeElement)), 'Tab keeps the focus in the popup');
await page.focus('#guide-ok'); await page.keyboard.press('Enter'); await wait(100);
check(!(await guide(page)).open, 'Enter on Got it closes it');
check(await page.evaluate(() => document.activeElement?.id) === 'move-in', 'then the focus goes to the move box the puzzle wanted it in');
check(await askHelp(page) && (await guide(page)).title === 'Visualisation tactics', 'the ? opens it again');
await page.keyboard.press('Escape'); await wait(100);
check(!(await guide(page)).open, 'Escape closes it');
check(!(await page.evaluate(() => document.getElementById('pane-train').classList.contains('tuning'))), 'Escape did nothing else (settings stay closed)');

await go(page, 'blind');
g = await guide(page);
check(g.open && g.title === 'Blind tactics', 'Blind tactics: its own guide', g.title);
await page.mouse.click(8, 430); await wait(100);   // outside the card
check(!(await guide(page)).open, 'a tap outside the card closes it');

await go(page, 'train');
check(!(await guide(page)).open, 'back on Visualisation tactics: no guide a second time');
await go(page, 'opening');
g = await guide(page);
check(g.open && g.title === 'Opening visualisation', 'Opening: its own guide', g.title);
check(await page.evaluate(() => document.querySelectorAll('#guide-body li').length === 3 && /Show solution/.test(document.getElementById('guide-body').textContent)), 'it follows the Visualisation tactics guide (3 points, Show solution)');
await page.click('#guide-x'); await wait(100);
check(!(await guide(page)).open, '× closes it');

// the ? brings it back
check(await askHelp(page) && (await guide(page)).title === 'Opening visualisation', 'the ? on Opening opens its guide again');
await page.click('#guide-ok'); await wait(100);

// after a reload: nothing seen shows again
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && window.__bt.guide); await wait(200);
check(!(await guide(page)).open, 'reload on a page already seen: no guide');
await go(page, 'home');
check(!(await guide(page)).open, 'Home: still no guide');

// "Don't show page guides"
await go(page, 'endgames');
g = await guide(page);
check(g.open && g.title === 'Endgames', 'Endgames: its guide', g.title);
await page.click('#guide-off'); await wait(100);
g = await guide(page);
check(!g.open && g.saved.off === true, '"Don\'t show page guides" closes it and switches them off', JSON.stringify(g.saved));
await go(page, 'games');
check(!(await guide(page)).open, 'guides off: none on Games');
check(await askHelp(page), 'Games has a ?');
g = await guide(page);
check(g.open && g.title === 'Games against Maia' && !g.off, 'the ? still works with guides off, without the switch-off link', JSON.stringify(g));
await page.click('#guide-ok'); await wait(100);

// Settings → Show the page guides again
await go(page, 'settings');
check(!(await guide(page)).open, 'guides off: none on Settings');
await page.click('#guide-reset'); await wait(100);
g = await guide(page);
check(g.saved && g.saved.off === false && Object.keys(g.saved.seen).length === 0, 'Show the page guides again: on, nothing seen', JSON.stringify(g.saved));
check(/again/.test(await page.$eval('#guide-msg', (e) => e.textContent)), 'it says so');
await go(page, 'stats');
g = await guide(page);
check(g.open && g.title === 'Stats', 'then Stats shows its guide', g.title);
await page.click('#guide-ok'); await page.close();

// ---- every page on a phone: its guide fits the screen, Got it in reach, a ? on the page
page = await open(PHONE);
const PAGES = { train: 'Visualisation tactics', opening: 'Opening visualisation', blind: 'Blind tactics',
  storm: 'Blind storm', streak: 'Blind streak', endgames: 'Endgames', games: 'Games against Maia', memo: 'Memorisation',
  drills: 'Drills', stats: 'Stats', settings: 'Settings' };
for (const [tab, title] of Object.entries(PAGES)) {
  await go(page, tab);
  g = await guide(page);
  if (tab !== 'settings') check(g.open && g.title === title, `phone, ${tab}: its guide by itself`, g.title);
  if (g.open) { await page.click('#guide-ok'); await wait(80); }
  check(await askHelp(page), `phone, ${tab}: a ? on the page`);
  g = await guide(page);
  const fit = await page.evaluate(() => {
    const c = document.querySelector('.guide-card').getBoundingClientRect(), ok = document.getElementById('guide-ok').getBoundingClientRect();
    return { top: c.top, bottom: c.bottom, okBottom: ok.bottom, h: innerHeight, w: c.width };
  });
  check(g.open && g.title === title && fit.top >= 0 && fit.bottom <= fit.h && fit.okBottom <= fit.h, `phone, ${tab}: the guide fits, Got it in view`, JSON.stringify(fit));
  await page.click('#guide-ok'); await wait(80);
}
// the section settings end with an "Explanation" fold: the same text as the page's guide
for (const [tab, sec] of [['train', 'train'], ['opening', 'train'], ['blind', 'train'], ['endgames', 'endgames'], ['games', 'games']]) {
  await go(page, tab);
  await page.evaluate((x) => window.__bt.tune(x), sec); await wait(150);
  const f = await page.evaluate((x) => {
    const d = document.querySelector(`#ss-${x} details.guide-fold`);
    if (!d) return null;
    const last = [...d.parentElement.children].filter((e) => !e.hidden).slice(-2)[0] === d;   // right above Done
    d.querySelector('summary').click();
    return { sum: d.querySelector('summary').textContent, open: d.open, text: d.querySelector('.guide-body').textContent.trim(), last };
  }, sec);
  await page.evaluate((x) => window.__bt.tune(x, false), sec); await wait(100);
  await askHelp(page);
  const pop = await page.$eval('#guide-body', (e) => e.textContent.trim());
  await page.click('#guide-ok'); await wait(80);
  check(f && f.sum === 'Explanation' && f.open && f.last && f.text.length > 100 && f.text === pop,
    `${tab} settings: an Explanation fold at the bottom with the guide's text`, f && `${f.sum} ${f.open} last ${f.last} ${f.text.slice(0, 50)}`);
}
// Settings: its guide only from its ?
page2 = await open(DESK);
await go(page2, 'settings');
check(!(await guide(page2)).open, 'Settings: no guide by itself');
check(await askHelp(page2) && (await guide(page2)).title === 'Settings', 'Settings: its ? still opens it');
await page2.close();

// logged in with Lichess: no guide by itself, unless asked for again in Settings
page2 = await open(DESK, true, { 'bt.v1.lichess': JSON.stringify({ token: 'test-token', username: 'tester', id: 'tester', at: Date.now(), checked: Date.now() }) });
await go(page2, 'train');
check(!(await guide(page2)).open, 'logged in: no guide by itself');
check(await askHelp(page2) && (await guide(page2)).title === 'Visualisation tactics', 'logged in: the ? still works');
await page2.click('#guide-ok'); await wait(80);
await go(page2, 'settings'); await page2.click('#guide-reset'); await wait(80);
await go(page2, 'endgames');
check((await guide(page2)).title === 'Endgames' && (await guide(page2)).open, 'logged in, after "Show the page guides again": they show');
await page2.close();

// Home, About and the install page explain themselves
for (const tab of ['home', 'about', 'install']) {
  await go(page, tab);
  check(!(await guide(page)).open, `${tab}: no guide`);
}
await page.close();

check(errors.length === 0, 'no page errors', errors.join(' | '));
await b.close();
console.log(failures ? `\n${failures} FAILED` : '\nALL PASS');
process.exit(failures ? 1 : 0);
