import puppeteer from 'puppeteer-core';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage();
await page.evaluateOnNewDocument(() => { try { localStorage.setItem('bt.v1.tab', 'train'); } catch { /* */ } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.setViewport({ width: 1280, height: 900 });
await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
const tacticsId = await page.evaluate(() => window.__bt.cur.p.id);
console.log('tactics pool:', await page.evaluate(() => window.__bt.pool().length));
// ---- opening mode
await page.$eval('#vis-menu [data-go=opening]', (e) => e.click()); await wait(400);
const op = await page.evaluate(() => { const c = window.__bt.cur; return { mode: c.mode, ply: c.p.ply, h: c.h, track: c.track, status: document.getElementById('status').textContent, viewHidden: document.getElementById('op-view').hidden, label: document.getElementById('r-plies').textContent, pool: window.__bt.pool().length }; });
console.log('opening:', op);
await page.screenshot({ path: 'shot-16-opening-board.png' });
await page.click('#op-view-seg button[data-v=empty]'); await wait(300);
console.log('empty view pieces on board:', await page.$$eval('#board piece', (p) => p.length), '| track', await page.evaluate(() => window.__bt.cur.track));
await page.click('#op-view-seg button[data-v=none]'); await wait(300);
console.log('none view: board hidden', await page.$eval('#pz-board', (e) => e.hidden), '| placeholder shown', await page.$eval('#pz-none', (e) => !e.hidden));
await page.screenshot({ path: 'shot-17-opening-none.png' });
const sol = await page.evaluate(() => window.__bt.cur.p.solution);
for (let i = 0; i < sol.length; i += 2) { await page.$eval('#move-in', (e) => { e.value = ''; e.focus(); }); await page.type('#move-in', sol[i]); await page.keyboard.press('Enter'); await wait(450); }
console.log('after solve:', await page.evaluate(() => ({ done: window.__bt.cur.done, boardShown: !document.getElementById('pz-board').hidden, rating: document.getElementById('r-val').textContent, label: document.getElementById('r-plies').textContent })));
// ---- back to tactics: same puzzle restored
await page.click('[data-tab=train]'); await wait(300);
console.log('tactics restored:', (await page.evaluate(() => window.__bt.cur.p.id)) === tacticsId, '| op-view hidden:', await page.$eval('#op-view', (e) => e.hidden));
// ---- games
await page.click('[data-tab=games]'); await wait(800);
console.log('games list:', await page.$eval('#gm-count', (e) => e.textContent), await page.$$eval('.gm-row', (r) => r.slice(0, 3).map((x) => x.textContent.replace(/\s+/g, ' ').trim())));
await page.click('.gm-row'); await wait(400);
console.log('opened:', await page.$eval('#gm-title', (e) => e.textContent), '| intro:', await page.$eval('#gm-note', (e) => e.textContent.slice(0, 80)));
for (let i = 0; i < 13; i++) await page.click('#gm-next');
await wait(300);
console.log('end note:', await page.$eval('#gm-note', (e) => e.textContent), '|', await page.$eval('#gm-pos', (e) => e.textContent));
await page.screenshot({ path: 'shot-18-games-study.png' });
// practice: play the game, one deliberate wrong move first
await page.click('#gm-mode button[data-v=practice]'); await wait(300);
async function clickSq(sq) {
  const box = await page.$eval('#gm-board', (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width }; });
  const f = sq.charCodeAt(0) - 97, r = Number(sq[1]) - 1, s = box.w / 8;
  await page.mouse.click(box.x + f * s + s / 2, box.y + (7 - r) * s + s / 2);
}
await clickSq('a2'); await wait(80); await clickSq('a3'); await wait(300);
console.log('wrong move ->', await page.$eval('#gm-pfeed', (e) => e.textContent));
const moves = await page.evaluate(() => window.__bt.gm.game.pos.slice(1).map((p) => [p.from, p.to]));
for (const [f, t] of moves) { await clickSq(f); await wait(60); await clickSq(t); await wait(220); }
await wait(400);
console.log('practice end:', await page.$eval('#gm-pfeed', (e) => e.textContent), '|', await page.evaluate(() => JSON.stringify(window.__bt.progress.games)));
await page.screenshot({ path: 'shot-19-games-practice.png' });
console.log('errors:', errors);
await b.close();
