// Blindfold endgame: "Show pieces" lasts until your next move; arrow for the opponent's last
// move (setting). Needs dist/ served on :8765.   node test-arrow.mjs
import puppeteer from 'puppeteer-core';
import { FEATURES } from './src/features.js';
import { mkdirSync } from 'node:fs';

const SHOTS = '/home/claude/shots';
mkdirSync(SHOTS, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage(); await page.setViewport({ width: 1280, height: 900 });
await page.evaluateOnNewDocument(() => { try { localStorage.setItem('bt.v1.tab', 'train'); } catch { /* */ } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
await page.click('[data-tab=endgames]'); await wait(500);
await page.evaluate(() => document.querySelector('#eg-mode [data-v=blind]')?.click()); await wait(500);   // (the switch is parked when speed endgames are off)
check(await page.$eval('#eb-arrow', (e) => e.checked), 'arrow setting on by default');
await page.evaluate(() => { window.__bt.tune('endgames', false); window.__bt.egNew(); });
await page.waitForFunction(() => window.__bt.eg && !window.__bt.eg.thinking, { timeout: 20000 });

const st = () => page.evaluate(() => ({ hidden: document.getElementById('eg-board').classList.contains('blind'),
  arrows: document.querySelectorAll('#eg-board svg.cg-shapes g line, #eg-board svg.cg-shapes line').length,
  peekBtn: document.getElementById('eg-peek').textContent, peeking: window.__bt.eg.peeking }));
const safeMove = () => page.evaluate(() => {
  const ch = window.__bt.eg.ch, ms = ch.moves({ verbose: true });
  const ok = ms.find((m) => { const f = ch.fen(); ch.move(m); const bad = ch.moves({ verbose: true }).some((r) => r.to === m.to); ch.load(f); return !bad; }) || ms[0];
  return ok.san;
});
const type = async (t) => {
  await page.$eval('#eg-move', (e) => { e.value = ''; e.focus(); }); await page.type('#eg-move', t); await page.keyboard.press('Enter');
  await wait(100); await page.waitForFunction(() => !window.__bt.eg.thinking, { timeout: 20000 }); await wait(400);
};
let s = await st();
check(s.arrows === 1 && !s.hidden, 'start: pieces visible, arrow for the opponent\'s last move', JSON.stringify(s));
await page.screenshot({ path: `${SHOTS}/arrow-start.png` });

await type(await safeMove());
s = await st();
check(s.hidden && s.arrows === 1, 'after my move: board blind, arrow for the reply', JSON.stringify(s));
await page.screenshot({ path: `${SHOTS}/arrow-blind.png` });

await page.click('#eg-peek'); await wait(200);
s = await st();
check(!s.hidden && s.peekBtn === 'Hide pieces', 'Show pieces shows them', JSON.stringify(s));
await type(await safeMove());
s = await st();
check(s.hidden && !s.peeking && s.peekBtn === 'Show pieces', 'next move hides them again', JSON.stringify(s));
check(await page.evaluate(() => window.__bt.eg.peeks) === 1, 'one peek counted');

// switch the arrow off mid-game
await page.$eval('#eb-arrow', (e) => e.click()); await wait(200);
check((await st()).arrows === 0, 'setting off: no arrow');
await page.$eval('#eb-arrow', (e) => e.click()); await wait(200);
check((await st()).arrows === 1, 'setting on again: arrow back');
check(await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.settings')).oppArrow) === true, 'setting saved');

// Play Maia setup shows the same setting for blindfold games
await page.click('[data-tab=games]'); await wait(300);
await page.evaluate(() => document.querySelector('#gm-section [data-v=maia]')?.click()); await wait(300);
await page.$eval('#pl-view [data-v=blind]', (e) => e.click()); await wait(100);
check(!(await page.$eval('#pl-arrow-row', (e) => e.hidden)) && await page.$eval('#pl-arrow', (e) => e.checked), 'Play Maia: arrow option shown for blindfold');
check(/round and hidden pieces/.test(await page.$eval('#pl-arrow-row', (e) => e.textContent)), 'its label names the modes it is for (it stays in the settings)');

check(!errors.length, 'no page errors', errors.join(' | '));
await b.close();
console.log(failures ? `${failures} FAILED` : 'all arrow tests passed');
process.exit(failures ? 1 : 0);
