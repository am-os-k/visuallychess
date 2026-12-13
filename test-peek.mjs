// Play Maia, blindfold: peeking then losing still costs rating in a rated game; casual games never change it.
import puppeteer from 'puppeteer-core';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage();
await page.setViewport({ width: 1280, height: 900 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
let fails = 0;
const check = (ok, what, extra = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${extra ? ' ' + extra : ''}`); if (!ok) fails++; };
await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
await page.click('[data-tab=games]'); await wait(300);
await page.evaluate(() => document.querySelector('#gm-section [data-v=maia]')?.click()); await wait(300);
// the game settings sit behind the icon (December 2026): click them as DOM elements
const tap = (sel) => page.$eval(sel, (e) => e.click());
await tap('#pl-color [data-v=white]'); await tap('#pl-view [data-v=blind]');
const rating = () => page.evaluate(() => window.__bt.progress.maia?.blind?.r ?? 1500);
async function game(mode) {
  await tap(`#pl-mode [data-v=${mode}]`);
  await page.click('#pl-new');
  await page.waitForFunction(() => window.__bt.pl && !window.__bt.pl.done, { timeout: 120000 });
  for (let i = 0; i < 2; i++) {
    await page.waitForFunction((n) => window.__bt.pl.san.length === n && !window.__bt.pl.thinking, { timeout: 30000 }, 2 * i);
    const s = await page.evaluate(() => window.__bt.pl.ch.moves()[0]);
    await page.type('#pl-move', s); await page.keyboard.press('Enter');
  }
  await page.waitForFunction(() => window.__bt.pl.san.length === 4 && !window.__bt.pl.thinking, { timeout: 30000 });
  await page.click('#pl-peek'); await wait(100);
  const info = await page.$eval('#pl-info', (e) => e.innerText.replace(/\n/g, ' | '));
  const before = await rating();
  await page.click('#pl-resign'); await wait(200);
  return { info, before, after: await rating(), result: await page.$eval('#pl-result', (e) => e.textContent),
    last: await page.evaluate(() => window.__bt.progress.maia.games.at(-1)) };
}
const c = await game('casual');
check(/^Casual · as White/.test(await page.$eval('#pl-track', (e) => e.textContent)) && !/won't count/.test(c.info), 'casual shown in the top line; no warning when peeking', c.info);
check(c.after === c.before && !c.last.rated && c.last.casual, 'casual loss: rating unchanged', c.result);
check(/Casual game: rating unchanged/.test(c.result), 'casual result text');
const r = await game('rated');
check(/a loss still will/.test(r.info), 'rated peek warning', r.info);
check(r.after < r.before && r.last.rated && r.last.peeks === 1, 'rated: peek then loss costs rating', r.result);
check(/You peeked: losses still count/.test(r.result), 'rated result text');
check(await page.$eval('#pl-list', (e) => e.textContent.includes('casual')), 'history marks the casual game');
check(!errors.length, 'no page errors', errors.join('; '));
console.log(fails ? `${fails} failed` : 'all checks passed');
await b.close();
process.exit(fails ? 1 : 0);
