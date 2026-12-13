// Maia as endgame opponent (blindfold, Stockfish judging) + move list layout setting.
import puppeteer from 'puppeteer-core';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage();
await page.evaluateOnNewDocument(() => { try { localStorage.setItem('bt.v1.tab', 'train'); } catch { /* */ } });
await page.setViewport({ width: 1280, height: 900 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
await page.click('[data-tab=endgames]'); await wait(300);
await page.evaluate(() => document.querySelector('#eg-mode [data-v=blind]')?.click()); await wait(500);   // (the switch is parked when speed endgames are off)
await page.select('#eg-opp', 'maia'); await wait(100);
console.log('maia row shown:', await page.$eval('#eg-maia-row', (e) => !e.hidden), '|', await page.$eval('#eg-maia-elo', (e) => e.options[e.selectedIndex].textContent), '|', await page.$eval('#eg-maia-note', (e) => e.textContent));
await page.select('#eg-maia-elo', '1200');
await page.evaluate(() => { window.__bt.tune('endgames', false); window.__bt.egNew(); }); await wait(400);
console.log('info:', await page.$eval('#eg-info', (e) => e.innerText.split('\n').pop()));
for (let i = 0; i < 3; i++) {
  const san = await page.evaluate(() => window.__bt.eg.ch.moves()[0]);
  await page.type('#eg-move', san); await page.keyboard.press('Enter');
  await page.waitForFunction((n) => window.__bt.eg.done || window.__bt.eg.san.length >= n, { timeout: 90000 }, 2 * (i + 1));
  if (await page.evaluate(() => window.__bt.eg.done)) break;
}
console.log('moves:', await page.$eval('#eg-moves', (e) => e.innerText.replace(/\s+/g, ' ')), '| note:', await page.$eval('#eg-note', (e) => e.textContent), '| result:', await page.$eval('#eg-result', (e) => e.textContent));
console.log('opp still maia:', await page.evaluate(() => window.__bt.eg.opp), '| status:', await page.evaluate(() => window.__bt.eg.status));
// move list layout
const cols = () => page.$eval('#eg-moves', (e) => getComputedStyle(e).gridTemplateColumns.split(' ').length);
console.log('columns default:', await cols());
await page.click('[data-tab=settings]'); await wait(200);
await page.select('#set-moverows', 'compact'); await wait(100);
await page.click('[data-tab=endgames]'); await wait(200);
console.log('columns compact:', await cols());
await page.click('[data-tab=settings]'); await page.select('#set-moverows', 'pairs'); await page.click('[data-tab=endgames]'); await wait(200);
console.log('columns back:', await cols());
console.log('errors:', errors);
await b.close();
