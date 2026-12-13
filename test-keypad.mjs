// The on-screen keypad (general setting) works in every move box: tactics/openings, endgames and
// games vs Maia. With it on, the boxes get inputmode="none" (no phone keyboard) and "Play" plays the
// move like Enter; a keypad is hidden while its move box is. On by default on phones (December 2026).
// Needs dist/ on :8765.   node test-keypad.mjs
import puppeteer from 'puppeteer-core';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage();
await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
const ready = () => page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()), { timeout: 60000 });
await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' }); await ready();
await page.evaluate(() => {
  const s = JSON.parse(localStorage.getItem('bt.v1.settings') || '{}');
  s.keypad = true;
  localStorage.setItem('bt.v1.settings', JSON.stringify(s));
});
await page.reload({ waitUntil: 'networkidle0' }); await ready();
const shown = (id) => page.$eval('#' + id, (e) => !!e.offsetParent && e.getBoundingClientRect().height > 0);
const mode = (id) => page.$eval('#' + id, (e) => e.getAttribute('inputmode'));
// type a SAN move with the keypad's buttons, then its Play
async function keypadType(kid, san) {
  const keys = san.startsWith('O-O') ? [san.replace(/[+#]/g, '')] : san.replace(/[+#]/g, '').split('');
  for (const k of keys) await page.$eval(`#${kid} [data-k="${k}"]`, (e) => e.click());
  await page.$eval(`#${kid} [data-k="go"]`, (e) => e.click());
}

// tactics (unchanged)
await page.evaluate(() => window.__bt.showTab('train')); await wait(300);
check(await shown('keypad') && await mode('move-in') === 'none', 'tactics: keypad shown, no phone keyboard');

// endgames
await page.evaluate(() => window.__bt.showTab('endgames')); await wait(1500);
if (!(await page.evaluate(() => window.__bt.eg))) await page.evaluate(() => { window.__bt.tune('endgames', false); window.__bt.egNew(); }); await wait(800);
await page.waitForFunction(() => { const g = window.__bt.eg; return g && !g.thinking && !g.done && g.ch.turn() === g.color[0]; }, { timeout: 30000 });
check(await shown('eg-keypad'), 'endgames: keypad shown under the move box');
check(await mode('eg-move') === 'none', 'endgames: move box asks for no phone keyboard');
await page.screenshot({ path: '/tmp/kp-endgame.png' });
const san = await page.evaluate(() => window.__bt.eg.ch.moves()[0]);
const n0 = await page.evaluate(() => window.__bt.eg.san.length);
await keypadType('eg-keypad', san);
await wait(300);
const after = await page.evaluate(() => ({ n: window.__bt.eg.san.length, first: window.__bt.eg.san.at(-1)?.san, box: document.getElementById('eg-move').value }));
check(after.n === n0 + 1 || (after.n > n0), 'endgames: keypad move played', `${san} → ${JSON.stringify(after)}`);
check(after.box === '', 'endgames: box cleared after the move');
// an illegal keypad move is counted, not played
await page.waitForFunction(() => { const g = window.__bt.eg; return g && (g.done || (!g.thinking && g.ch.turn() === g.color[0])); }, { timeout: 30000 });
if (!(await page.evaluate(() => window.__bt.eg.done))) {
  const bad0 = await page.evaluate(() => window.__bt.eg.bad);
  await page.$eval('#eg-move', (e) => { e.value = ''; });
  for (const k of ['K', 'a', '1']) await page.$eval(`#eg-keypad [data-k="${k}"]`, (e) => e.click());
  await page.$eval('#eg-keypad [data-k="back"]', (e) => e.click());
  check(await page.$eval('#eg-move', (e) => e.value) === 'Ka', 'endgames: ⌫ deletes the last character');
  await page.$eval('#eg-keypad [data-k="clear"]', (e) => e.click());
  check(await page.$eval('#eg-move', (e) => e.value) === '', 'endgames: Clear empties the box');
  const legal = await page.evaluate(() => window.__bt.eg.ch.moves({ verbose: true }).map((m) => m.san));
  const bad = ['Ka1', 'Kh8', 'Ka8', 'Kh1'].find((m) => !legal.includes(m));
  for (const k of bad.split('')) await page.$eval(`#eg-keypad [data-k="${k}"]`, (e) => e.click());
  await page.$eval('#eg-keypad [data-k="go"]', (e) => e.click()); await wait(200);
  check(await page.evaluate(() => window.__bt.eg.bad) === bad0 + 1, 'endgames: an illegal keypad move counts like a typed one', bad);
  await page.$eval('#eg-giveup', (e) => e.click()); await wait(400);
}
check(await page.evaluate(() => window.__bt.eg.done), 'endgames: position over');
check(!(await shown('eg-keypad')), 'endgames: keypad hidden once the move box is (position over)');

// games vs Maia
await page.evaluate(() => window.__bt.showTab('games')); await wait(800);
check(!(await shown('pl-keypad')), 'games: no keypad before a game starts');
await page.$eval('#pl-new', (e) => e.click());
await page.waitForFunction(() => { const g = window.__bt.pl; return g && !g.done && !g.thinking && g.ch.turn() === g.color[0]; }, { timeout: 120000 }).catch(() => {});
check(await shown('pl-keypad') && await mode('pl-move') === 'none', 'games: keypad shown, no phone keyboard');
await page.screenshot({ path: '/tmp/kp-games.png' });
const pl = await page.evaluate(() => { const g = window.__bt.pl; return g && !g.done && g.ch.turn() === g.color[0] ? { san: g.ch.moves()[0], n: g.ch.history().length } : null; });
if (pl) {
  await keypadType('pl-keypad', pl.san); await wait(300);
  const n = await page.evaluate(() => window.__bt.pl.ch.history().length);
  check(n > pl.n, 'games: keypad move played', `${pl.san}: ${pl.n} → ${n}`);
} else check(false, 'games: our turn never came');

// keypad off: every box back to the phone keyboard
await page.evaluate(() => window.__bt.showTab('settings')); await wait(300);
await page.$eval('#set-keypad', (e) => e.click()); await wait(200);
const off = await page.evaluate(() => ['keypad', 'eg-keypad', 'pl-keypad'].map((id) => document.getElementById(id).hidden)
  .concat(['move-in', 'eg-move', 'pl-move'].map((id) => document.getElementById(id).getAttribute('inputmode') === 'text')));
check(off.every(Boolean), 'keypad off: all keypads hidden, phone keyboard back in all boxes', JSON.stringify(off));
// a turned-off keypad stays off after a reload
await page.reload({ waitUntil: 'networkidle0' }); await ready();
check(await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('bt.v1.settings')); return s.keypad === false && s.keypadSet === true; })
  && await page.$eval('#keypad', (e) => e.hidden), 'phone: switched off by hand stays off');

// default: on for phones, off for computers (fresh storage); an old saved "off" on a phone becomes on
async function fresh(vp, saved) {
  const p = await b.newPage(); await p.setViewport(vp);
  p.on('pageerror', (e) => errors.push(String(e)));
  await p.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
  await p.evaluate((saved) => { localStorage.clear(); if (saved) localStorage.setItem('bt.v1.settings', JSON.stringify(saved)); }, saved);
  await p.reload({ waitUntil: 'networkidle0' });
  await p.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()), { timeout: 60000 });
  const on = await p.evaluate(() => !document.getElementById('keypad').hidden);
  await p.evaluate(() => window.__bt.showTab('settings')); await wait(300);
  const r = await p.evaluate((on) => ({ on, box: document.getElementById('set-keypad').checked, coarse: matchMedia('(pointer: coarse)').matches, w: screen.width }), on);
  await p.close(); return r;
}
const PHONE = { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
let r = await fresh(PHONE);
check(r.on && r.box, 'phone, first visit: keypad on by default', JSON.stringify(r));
r = await fresh({ width: 1280, height: 900 });
check(!r.on && !r.box, 'computer, first visit: keypad off', JSON.stringify(r));
r = await fresh({ width: 1024, height: 1366, isMobile: true, hasTouch: true });
check(!r.on, 'tablet (iPad size): keypad off', JSON.stringify(r));
r = await fresh(PHONE, { keypad: false, board: 'brown' });
check(r.on, 'phone with an older saved "off" (never chosen by hand): on', JSON.stringify(r));
r = await fresh({ width: 1280, height: 900 }, { keypad: true });
check(r.on, 'computer where it was switched on before: stays on', JSON.stringify(r));
check(!errors.length, 'no page errors', errors.join(' | '));
await b.close();
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
process.exit(failures ? 1 : 0);
