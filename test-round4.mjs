// December 2026, round 4: knight instead of the house on phones, side-to-move texts, no lone
// move number, and the "new update" dot + box (a real service-worker update on localhost).
import puppeteer from 'puppeteer-core';
import { readFileSync, writeFileSync } from 'node:fs';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) fails++; };
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const errors = [];
const open = async (w, h, tab = 'train') => {
  const page = await b.newPage();
  await page.evaluateOnNewDocument((t) => { try { if (!localStorage.getItem('bt.v1.tab')) localStorage.setItem('bt.v1.tab', t); } catch { /* */ } }, tab);
  await page.setViewport({ width: w, height: h });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
  return page;
};
const vis = (page, sel) => page.$eval(sel, (e) => e.checkVisibility()).catch(() => false);

// 1. header: knight on phones, house on desktop
const phone = await open(390, 800);
check(await vis(phone, '.tabs [data-tab=home] .tab-knight') && !(await vis(phone, '.tabs [data-tab=home] .tab-house')), 'phone: knight in the home tab, no house');
const kb = await phone.$eval('.tabs [data-tab=home] .tab-knight', (e) => { const r = e.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; });
check(kb[0] >= 24 && kb[1] >= 20, `phone: knight is drawn (${kb.join('×')})`);
await phone.$eval('.tabs [data-tab=home]', (e) => e.click()); await wait(200);
check(await phone.evaluate(() => window.__bt.tab) === 'home', 'phone: tapping the knight opens Home');
await phone.screenshot({ path: '/home/claude/shots/r4-phone-home.png' });
const desk = await open(1280, 860);
check(await vis(desk, '.tabs [data-tab=home] .tab-house') && !(await vis(desk, '.tabs [data-tab=home] .tab-knight')) && await vis(desk, '.brand svg.logo'),
  'desktop: house tab plus the knight and name on the left');

// 2. tactics: the input names the side to move
check(/^(White|Black) to move, e\.g\. Nxe5$/.test(await desk.$eval('#move-in', (e) => e.placeholder)), 'tactics: "White/Black to move" in the input');

// 3. endgames: side to move in the input, no list before the first move
await desk.$eval('[data-tab=endgames]', (e) => e.click());
await desk.waitForFunction(() => window.__bt.eg && window.__bt.eg.ch, { timeout: 15000 });
let seen = new Set();
for (let i = 0; i < 12 && seen.size < 2; i++) {
  await desk.waitForFunction(() => window.__bt.eg && !window.__bt.eg.thinking, { timeout: 15000 });
  const s = await desk.evaluate(() => ({ color: window.__bt.eg.color, n: window.__bt.eg.san.length,
    ph: document.getElementById('eg-move').placeholder, list: document.getElementById('eg-moves').hidden, txt: document.getElementById('eg-moves').innerText }));
  if (s.n === 0 && !seen.has(s.color)) {
    seen.add(s.color);
    check(s.ph === `${s.color === 'white' ? 'White' : 'Black'} to move, e.g. Kd4`, `endgame as ${s.color}: input says "${s.ph}"`);
    check(s.list && !/…|Your move/.test(s.txt), `endgame as ${s.color}: no move list (no "49. …") before the first move`);
  }
  await desk.$eval('#eg-next', (e) => e.click()); await wait(400);
}
check(seen.size >= 1, `endgames checked as: ${[...seen].join(', ')}`);
await desk.waitForFunction(() => window.__bt.eg && !window.__bt.eg.thinking && window.__bt.eg.san.length === 0, { timeout: 15000 });
const san = await desk.evaluate(() => window.__bt.eg.ch.moves()[0]);
await desk.type('#eg-move', san); await desk.keyboard.press('Enter');
await desk.waitForFunction(() => !document.getElementById('eg-moves').hidden, { timeout: 15000 });
check((await desk.$eval('#eg-moves', (e) => e.innerText)).includes(san), `endgame: the list appears with the first move (${san})`);

// 4. games vs Maia: as White, the input says so and there is no list yet
await desk.$eval('[data-tab=games]', (e) => e.click()); await wait(300);
await desk.evaluate(() => window.__bt.tune('games', true)); await wait(100);
await desk.$eval('#pl-color [data-v=white]', (e) => e.click());
await desk.evaluate(() => window.__bt.tune('games', false)); await wait(100);
await desk.$eval('#pl-new', (e) => e.click());
await desk.waitForFunction(() => window.__bt.pl && window.__bt.pl.color, { timeout: 90000 }); await wait(200);   // Maia loads first
check(await desk.$eval('#pl-move', (e) => e.placeholder) === 'White to move, e.g. Nf3', 'games as White: "White to move, e.g. Nf3"');
check(await desk.$eval('#pl-moves', (e) => e.hidden), 'games: no move list before the first move');

// 5. update: a new sw.js is found, takes over, the gear gets a dot, Settings offers to load it
const page = await open(1280, 860, 'settings');
await page.waitForFunction(() => navigator.serviceWorker.controller, { timeout: 30000 });
await page.reload({ waitUntil: 'networkidle0' });                       // now an old version is in charge
await page.waitForFunction(() => window.__bt && navigator.serviceWorker.controller);
check(!(await page.$eval('.tabs [data-tab=settings]', (e) => e.classList.contains('has-update'))) && !(await vis(page, '#update-box')), 'no dot, no box while up to date');
const swPath = 'dist/sw.js', orig = readFileSync(swPath, 'utf8');
writeFileSync(swPath, orig.replace(/bt-shell-\d+/, 'bt-shell-99990101000000'));
try {
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()));
  await page.waitForFunction(() => document.querySelector('.tabs [data-tab=settings]').classList.contains('has-update'), { timeout: 30000 });
  check(true, 'new version found: dot on the settings gear');
  const dot = await page.$eval('.tabs [data-tab=settings]', (e) => getComputedStyle(e, '::after').backgroundColor);
  check(dot === 'rgb(54, 146, 231)', `the dot is blue (${dot})`);
  await page.$eval('[data-tab=settings]', (e) => e.click()); await wait(200);
  const box = await page.$eval('#update-box', (e) => ({ shown: e.checkVisibility(), text: e.textContent, first: e === e.parentElement.firstElementChild }));
  check(box.shown && box.first && box.text === 'New update ready: click to load it', `Settings starts with "${box.text}"`);
  await page.screenshot({ path: '/home/claude/shots/r4-update.png' });
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.$eval('#update-box', (e) => e.click())]);
  await page.waitForFunction(() => window.__bt);
  const shell = await page.evaluate(() => caches.keys());
  check(shell.includes('bt-shell-99990101000000') && !shell.some((k) => /^bt-shell-(?!9999)/.test(k)), `reloaded into the new version (caches: ${shell.join(', ')})`);
  check(!(await page.$eval('.tabs [data-tab=settings]', (e) => e.classList.contains('has-update'))) && !(await vis(page, '#update-box')), 'after the reload: no dot, no box');
} finally { writeFileSync(swPath, orig); }
// a first visit (no old version) announces nothing
const fresh = await (await b.createBrowserContext()).newPage();
await fresh.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
await fresh.waitForFunction(() => navigator.serviceWorker.controller, { timeout: 30000 }); await wait(300);
check(!(await fresh.$eval('.tabs [data-tab=settings]', (e) => e.classList.contains('has-update'))), 'first visit: no update dot');

check(!errors.length, `no page errors${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
await b.close();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
