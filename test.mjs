import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], headless: 'new' });
const page = await browser.newPage();
await page.evaluateOnNewDocument(() => { try { localStorage.setItem('bt.v1.tab', 'train'); } catch { /* */ } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.setViewport({ width: 1280, height: 800 });
await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
await page.screenshot({ path: 'shot-1-start.png' });
console.log('review hidden during puzzle:', await page.$eval('#review', e => getComputedStyle(e).display));
const info = await page.evaluate(() => { const c = window.__bt.cur; return { id: c.p.id, h: c.h, sol: c.p.solution, color: c.p.color, status: document.getElementById('status').textContent, moves: document.getElementById('moves').textContent }; });
console.log('puzzle', info);
const type = async (t) => { await page.$eval('#move-in', e => { e.value = ''; e.focus(); }); await page.type('#move-in', t); await page.keyboard.press('Enter'); await new Promise(r => setTimeout(r, 500)); };
// 1) garbage input -> no penalty
await type('hello');
console.log('garbage ->', await page.$eval('#feedback', e => e.textContent), 'failed?', await page.evaluate(() => window.__bt.cur.failed));
// 2) solve cleanly, typing in lowercase-ish forms
for (let i = 0; i < info.sol.length; i += 2) {
  let mv = info.sol[i].replace(/[+#]/g, '');
  if (i === 0 && /^[NBRQK]/.test(mv)) mv = mv[0].toLowerCase() + mv.slice(1);  // test lowercase piece letter
  await type(mv);
  console.log('typed', mv, '->', await page.$eval('#feedback', e => e.textContent));
}
console.log('after solve:', await page.evaluate(() => ({ done: window.__bt.cur.done, failed: window.__bt.cur.failed, rating: document.getElementById('r-val').textContent, delta: document.getElementById('r-delta').textContent })));
await page.screenshot({ path: 'shot-2-solved.png' });
// review: go to first position
await page.click('#rv-first'); await new Promise(r => setTimeout(r, 300));
// 3) next puzzle via Enter on focused Next button, then a wrong move
await page.click('#btn-next'); await new Promise(r => setTimeout(r, 400));
const p2 = await page.evaluate(() => window.__bt.cur.p.id);
await type('Ka1');
console.log('wrong ->', await page.$eval('#feedback', e => e.textContent), await page.evaluate(() => ({ failed: window.__bt.cur.failed, rating: document.getElementById('r-val').textContent, delta: document.getElementById('r-delta').textContent })));
await page.click('#btn-solution'); await new Promise(r => setTimeout(r, 400));
await page.screenshot({ path: 'shot-3-failed.png' });
// 4) settings & stats tabs
await page.click('[data-tab=settings]'); await new Promise(r => setTimeout(r, 300));
await page.$eval('#set-plies', (e) => { e.value = '8'; e.dispatchEvent(new Event('change')); }); await new Promise(r => setTimeout(r, 300));
console.log('pool:', await page.$eval('#pool-count', e => e.textContent));
await page.screenshot({ path: 'shot-4-settings.png', fullPage: true });
await page.click('[data-tab=stats]'); await new Promise(r => setTimeout(r, 400));
await page.screenshot({ path: 'shot-5-stats.png', fullPage: true });
// 5) phone layout with keypad
await page.click('[data-tab=settings]'); await page.click('#set-keypad'); await page.click('[data-tab=train]');
await page.setViewport({ width: 390, height: 844, isMobile: true });
await page.click('#btn-next').catch(() => {}); await new Promise(r => setTimeout(r, 500));
await page.screenshot({ path: 'shot-6-phone.png', fullPage: true });
await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
await page.setViewport({ width: 1100, height: 760 });
await page.click('[data-tab=settings]'); await page.click('#set-keypad'); await page.click('[data-tab=train]'); await new Promise(r => setTimeout(r, 400));
await page.screenshot({ path: 'shot-7-dark.png' });
console.log('progress attempts:', await page.evaluate(() => window.__bt.progress.attempts.length), 'errors:', errors);
await browser.close();
