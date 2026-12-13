// Play Maia: download, blindfold game from move 1, typed moves, Maia resigns or mates, rating update,
// draw offer, peek → a loss still rated, PGN, persistence, offline cache of the model.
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
await page.reload({ waitUntil: 'networkidle0' });           // now controlled by the service worker
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
await page.click('[data-tab=games]'); await wait(300);
await page.evaluate(() => document.querySelector('#gm-section [data-v=maia]')?.click()); await wait(300);
console.log('button:', await page.$eval('#pl-new', (e) => e.textContent), '| info:', await page.$eval('#pl-info', (e) => e.innerText));
await page.click('#pl-color [data-v=white]'); await page.click('#pl-view [data-v=blind]');
await page.click('#pl-new');
await page.waitForFunction(() => window.__bt.pl && !window.__bt.pl.done, { timeout: 60000 });
const visiblePieces = () => page.$$eval('#pl-board piece', (ps) => ps.filter((p) => getComputedStyle(p).opacity !== '0').length);
console.log('game started; blind:', await page.$eval('#pl-board', (e) => e.classList.contains('blind')), '| visible pieces:', await visiblePieces(), '| top:', await page.$eval('#pl-top', (e) => e.textContent));
// early draw offer
await page.type('#pl-move', 'e4'); await page.keyboard.press('Enter');
await page.waitForFunction(() => window.__bt.pl.san.length >= 2, { timeout: 20000 });
await page.click('#pl-draw'); await wait(100);
console.log('draw offer at move 2:', await page.$eval('#pl-note', (e) => e.textContent));
// play on with strong moves (Maia at 2600 chooses for us), typed into the box
let moves = 1;
for (; moves < 150; moves++) {
  const st = await page.evaluate(() => ({ done: window.__bt.pl.done, n: window.__bt.pl.san.length }));
  if (st.done) break;
  await page.waitForFunction(() => window.__bt.pl.done || (!window.__bt.pl.thinking && window.__bt.pl.san.length % 2 === 0), { timeout: 20000 });
  if (await page.evaluate(() => window.__bt.pl.done)) break;
  const san = await page.evaluate(async () => {
    const g = window.__bt.pl;
    const r = await window.__bt.maia.predict({ fen: g.ch.fen(), priorMoves: g.uci, selfElo: 2600, oppoElo: 1500 });
    const best = [...r.moves].sort((a, b) => b[1] - a[1])[0][0];
    return g.ch.moves({ verbose: true }).find((m) => m.from + m.to + (m.promotion || '') === best || (m.from + m.to === best.slice(0, 4) && !best[4])).san;
  });
  await page.type('#pl-move', san); await page.keyboard.press('Enter');
  await wait(50);
}
await page.waitForFunction(() => window.__bt.pl.done, { timeout: 30000 });
console.log(`game 1 over after ${moves} of my moves:`, await page.$eval('#pl-result', (e) => e.textContent));
console.log('board revealed:', !(await page.$eval('#pl-board', (e) => e.classList.contains('blind'))), '| visible pieces:', await visiblePieces());
console.log('rating shown:', await page.$eval('#pl-rating', (e) => e.textContent), '| history:', await page.$eval('#pl-list', (e) => e.innerText.split('\n')[0]));
await page.screenshot({ path: '/home/claude/shots/pl-done.png' });
await page.click('#pl-copy'); await wait(200);
console.log('copy:', (await page.$eval('#pl-note', (e) => e.innerText || e.querySelector('textarea')?.value || '')).slice(0, 80).replace(/\n/g, ' | '));
// game 2: black, peek, then resign → still a rated loss (peeking only voids wins and draws)
await page.click('#pl-color [data-v=black]');
await page.click('#pl-new');
await page.waitForFunction(() => window.__bt.pl && !window.__bt.pl.done && window.__bt.pl.san.length === 1, { timeout: 20000 });
console.log('game 2: Maia opened with', await page.evaluate(() => window.__bt.pl.san[0]), '| orientation black:', await page.$eval('#pl-board', (e) => !!e.querySelector('.orientation-black')));
for (let i = 0; i < 2; i++) {
  const s = await page.evaluate(() => window.__bt.pl.ch.moves()[0]);
  await page.type('#pl-move', s); await page.keyboard.press('Enter');
  await page.waitForFunction((n) => window.__bt.pl.san.length >= n, { timeout: 20000 }, 3 + 2 * i);
}
await page.click('#pl-peek'); await wait(100);
console.log('peek: blind', await page.$eval('#pl-board', (e) => e.classList.contains('blind')), '| info:', await page.$eval('#pl-info', (e) => e.innerText.split('\n').pop()));
await page.click('#pl-resign'); await wait(200);
console.log('game 2:', await page.$eval('#pl-result', (e) => e.textContent));
const cached = await page.evaluate(async () => (await (await caches.open('bt-data')).keys()).map((r) => r.url.split('/').pop()));
console.log('offline cache:', cached);
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
await page.click('[data-tab=games]'); await wait(300);
console.log('after reload: button', await page.$eval('#pl-new', (e) => e.textContent), '| games stored', await page.evaluate(() => window.__bt.progress.maia.games.length), '| rating', await page.$eval('#pl-rating', (e) => e.textContent));
// phone layout
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
await page.$eval('[data-tab=games]', (e) => e.click()); await wait(300);
await page.$eval('#pl-color [data-v=white]', (e) => e.click());
await page.$eval('#pl-new', (e) => e.click());
await page.waitForFunction(() => window.__bt.pl && !window.__bt.pl.done, { timeout: 30000 });
for (const s of ['e4', 'Nf3']) { await page.type('#pl-move', s); await page.keyboard.press('Enter'); await page.waitForFunction((n) => window.__bt.pl.san.length >= n || window.__bt.pl.done, { timeout: 20000 }, s === 'e4' ? 2 : 4); }
await page.evaluate(() => window.scrollTo(0, 0));
await page.screenshot({ path: '/home/claude/shots/pl-phone.png' });
console.log('errors:', errors);
await b.close();
