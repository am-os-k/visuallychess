// Home cards (one per section, blind tactics, storm and streak together; every link opens its page), the install page ("Use visuallychess as
// an app": this device's section first and open, the one-step Install button only when the browser
// offers its install dialog, a note inside the installed app), and the links between home, about and
// install.   Needs dist/ on :8765.   node test-install.mjs
import puppeteer from 'puppeteer-core';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const errors = [];
async function open({ ua, standalone = false, width = 1280 } = {}) {
  const ctx = await b.createBrowserContext();   // fresh storage: a first visit
  const page = await ctx.newPage(); await page.setViewport({ width, height: 900 });
  if (ua) await page.setUserAgent(ua);
  if (standalone) await page.evaluateOnNewDocument(() => Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true }));
  page.on('pageerror', (e) => errors.push(String(e)));
  // (jsDelivr can't be reached from the test machine: the engines' files then come from this site)
  page.on('console', (m) => { if (m.type() === 'error' && !/^https:\/\/cdn\.jsdelivr\.net\//.test(m.location()?.url || '')) errors.push(m.text()); });
  await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()), { timeout: 60000 });
  return page;
}
const shown = (page, sel) => page.$eval(sel, (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length)).catch(() => false);
const tab = (page) => page.evaluate(() => window.__bt.tab);
const PANE = { opening: 'train', storm: 'runs', streak: 'runs', blind: 'train' };

// ---- home: the cards
let page = await open();
check(await tab(page) === 'home', 'first visit: home');
const cards = await page.$$eval('#pane-home .home-card', (cs) => cs.map((c) => ({ h: c.querySelector('h2').textContent,
  go: [...c.querySelectorAll('[data-go]')].map((x) => x.dataset.go), drill: [...c.querySelectorAll('[data-drill]')].map((x) => x.dataset.drill) })));
check(cards.map((c) => c.h).join('|') === 'Visualisation|Blind tactics|Endgames|Games against Maia|Memorisation|Drills',
  'six cards in menu order', cards.map((c) => c.h).join('|'));
check(cards[0].go.join() === 'train,opening', 'one card for Visualisation tactics and Opening visualisation (his wish, Dec 17)', cards[0].go.join());
check(cards[1].go.join() === 'blind,storm,streak', 'one card for Blind tactics, Blind storm and Blind streak (his wish)', cards[1].go.join());
check(await page.$$eval('#pane-home .home-card', (cs) => cs.every((c) => !c.hidden && c.offsetHeight > 0)), 'every card shown');
for (const c of cards) {
  for (const go of c.go) {
    await page.evaluate(() => window.__bt.showTab('home'));
    await page.click(`#pane-home .home-card [data-go="${go}"]`); await wait(250);
    const pane = PANE[go] || go;
    check(await tab(page) === go && await shown(page, `#pane-${pane}`), `home: "${c.h}" link opens ${go}`);
  }
}
for (const d of cards.find((c) => c.h === 'Drills').drill) {
  await page.evaluate(() => window.__bt.showTab('home'));
  await page.click(`#pane-home [data-drill="${d}"]`); await wait(250);
  const name = await page.$eval('#dr-name', (e) => e.textContent);
  const menu = await page.$eval(`#more-menu [data-drill="${d}"]`, (e) => e.textContent);
  check(await tab(page) === 'drills' && name === menu, `home: drill link opens ${menu}`, name);
}

// ---- home → install → about → install → home
await page.evaluate(() => window.__bt.showTab('home'));
await page.click('#pane-home [data-go=install]'); await wait(250);
check(await tab(page) === 'install' && await shown(page, '#pane-install') && !(await shown(page, '#board')), 'home → install page, no board');
const folds = await page.$$eval('#inst-list > details', (ds) => ds.map((d) => ({ os: d.dataset.os, open: d.open, here: !d.querySelector('.inst-here').hidden })));
check(folds.length === 5 && ['ios', 'android', 'mac', 'windows', 'linux'].every((o) => folds.some((f) => f.os === o)), 'five systems', folds.map((f) => f.os).join(','));
check(folds[0].os === 'linux' && folds[0].open && folds[0].here && folds.slice(1).every((f) => !f.open && !f.here), 'this device (Linux) first, open, marked', JSON.stringify(folds[0]));
check(!(await shown(page, '#inst-one')) && !(await shown(page, '#inst-now')), 'no install offer, no note: no button');
await page.click('#pane-install [data-go=about]'); await wait(200);
check(await tab(page) === 'about', 'install → about');
await page.click('#pane-about [data-go=install]'); await wait(200);
check(await tab(page) === 'install', 'about → install');
await page.click('#pane-install [data-go=home]'); await wait(200);
check(await tab(page) === 'home', 'install → home');
await page.reload({ waitUntil: 'networkidle0' }); await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()), { timeout: 60000 });
await page.evaluate(() => window.__bt.showTab('install'));
await page.reload({ waitUntil: 'networkidle0' }); await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()), { timeout: 60000 });
check(await tab(page) === 'install', 'reload: back on the install page');
// Settings → Backup links here too
await page.click('[data-tab=settings]'); await wait(250);
await page.$eval('#backup details.bk-more', (d) => { d.open = true; });
await page.click('#backup [data-go=install]'); await wait(250);
check(await tab(page) === 'install', 'settings → backup → install page');

// ---- the browser's install dialog (Chrome / Edge): a one-step button
const fake = () => page.evaluate((outcome) => {
  window.__prompted = 0;
  const e = new Event('beforeinstallprompt', { cancelable: true });
  e.prompt = async () => { window.__prompted++; };
  e.userChoice = Promise.resolve({ outcome });
  window.dispatchEvent(e);
  return e.defaultPrevented;
}, 'dismissed');
check(await fake() && await shown(page, '#inst-one'), 'install offer: Chrome\'s own bar kept away, Install button shown');
await page.click('#inst-btn'); await wait(200);
check(await page.evaluate(() => window.__prompted) === 1 && !(await shown(page, '#inst-one')), 'Install: the dialog once, button gone (dismissed)');
await fake();
await page.evaluate(() => window.dispatchEvent(new Event('appinstalled'))); await wait(100);
check(!(await shown(page, '#inst-one')) && /Installed/.test(await page.$eval('#inst-now', (e) => e.textContent)) && await shown(page, '#inst-now'), 'installed: button gone, note shown');
await page.browserContext().close();

// ---- iPhone: the iPhone section first; an iPad (poses as a Mac) too; a Mac
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36';
const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
for (const [ua, os, name, width] of [[IPHONE, 'ios', 'iPhone', 390], [ANDROID, 'android', 'Android', 412], [MAC, 'mac', 'Mac', 1280], [WIN, 'windows', 'Windows', 1280]]) {
  page = await open({ ua, width });
  await page.evaluate(() => window.__bt.showTab('install'));
  const first = await page.$eval('#inst-list > details', (d) => ({ os: d.dataset.os, open: d.open }));
  check(first.os === os && first.open, `${name}: its section first and open`, first.os);
  if (os === 'mac') {
    const mac = await page.$eval('#inst-list > details[data-os="mac"]', (d) => d.textContent);
    check(['Safari', 'Chrome', 'Edge', 'Brave', 'Firefox'].every((w) => mac.includes(w)) && /Firefox can't install/.test(mac),
      'Mac: steps for Safari, Chrome, Edge and Brave, and a note that Firefox can\'t install it');
  }
  await page.browserContext().close();
}
const { deviceOs } = await import('./src/install.js');
check(deviceOs(MAC, 5) === 'ios' && deviceOs(MAC, 0) === 'mac' && deviceOs('Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) Chrome/143', 0) === 'linux', 'iPad (Mac with touch) → iPhone and iPad; Chromebook → Linux and Chromebook');

// ---- inside the installed app: a note, never the button
page = await open({ ua: IPHONE, standalone: true, width: 390 });
await page.evaluate(() => window.__bt.showTab('install'));
check(await shown(page, '#inst-now') && /installed app right now/.test(await page.$eval('#inst-now', (e) => e.textContent)), 'installed app: "You are using the installed app right now."');
await page.evaluate(() => { const e = new Event('beforeinstallprompt', { cancelable: true }); e.prompt = async () => {}; e.userChoice = Promise.resolve({ outcome: 'dismissed' }); window.dispatchEvent(e); });
check(!(await shown(page, '#inst-one')), 'installed app: no Install button');
const narrow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
check(narrow, 'phone width: install page fits without sideways scrolling');
await page.evaluate(() => window.__bt.showTab('home'));
check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'phone width: home page fits');
await page.browserContext().close();

check(!errors.length, 'no page errors', errors.join(' | '));
await b.close();
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
process.exit(failures ? 1 : 0);
