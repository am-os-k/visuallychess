import puppeteer from 'puppeteer-core';
import { relayRemote, lichessUser } from './testlib.mjs';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new',
  args: ['--no-sandbox'] });
const page = await b.newPage();
await page.evaluateOnNewDocument(() => { try { localStorage.setItem('bt.v1.tab', 'train'); } catch { /* */ } });
await page.setUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
await relayRemote(page);
page.on('requestfailed', (r) => console.log('REQUEST FAILED', r.url().slice(0, 90), r.failure()?.errorText));
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.setViewport({ width: 1280, height: 900 });
await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await page.click('[data-tab=settings]'); await wait(300);
// families + search
await page.type('#fam-search', 'sicil'); await wait(200);
console.log('families:', await page.$$eval('#fam-list .ol-row', (r) => r.map((x) => x.textContent.trim()).slice(0, 3)));
await page.click('#fam-list .ol-row button[data-act=family]'); await wait(300);
console.log('active:', await page.$eval('#open-active', (e) => e.textContent), '| pool:', await page.$eval('#pool-count', (e) => e.textContent));
// explorer
await page.click('[data-act=mode][data-v=explorer]'); await wait(500);
for (const m of ['e4', 'c5']) { await page.type('#ex-san', m); await page.keyboard.press('Enter'); await wait(300); }
console.log('line:', await page.$eval('#ex-line', (e) => e.textContent), '|', await page.$eval('#ex-count', (e) => e.textContent));
console.log('next:', await page.$$eval('#ex-next .nx', (r) => r.slice(0, 4).map((x) => x.textContent.replace(/\s+/g, ' ').trim())));
await page.click('#ex-next .nx'); await wait(300);   // click top next move
console.log('after click:', await page.$eval('#ex-line', (e) => e.textContent), '|', await page.$eval('#ex-count', (e) => e.textContent));
await page.type('#ex-name', 'My Sicilian'); await page.click('[data-act=ex-save]'); await wait(300);
await page.screenshot({ path: 'shot-9-explorer.png', fullPage: true });
await page.click('[data-act=mode][data-v=families]'); await wait(300);
await page.$eval('#fam-search', (e) => { e.value = ''; e.dispatchEvent(new Event('input')); }); await wait(200);
console.log('saved row:', await page.$eval('#fam-list .ol-row', (e) => e.textContent.replace(/\s+/g, ' ').trim()));
// my games
await page.click('[data-act=mode][data-v=games]'); await wait(300);
await page.type('#rep-user', lichessUser());
await page.select('#rep-max', '300');
await page.click('#rep-import');
await page.waitForFunction(() => /Loaded|Couldn|No /.test(document.getElementById('rep-msg').textContent), { timeout: 90000 });
console.log('import:', await page.$eval('#rep-msg', (e) => e.textContent));
console.log('white rows:', await page.$$eval('#rep-result .rep-row', (r) => r.slice(0, 5).map((x) => x.textContent.replace(/\s+/g, ' ').trim())));
await page.click('#rep-result button[data-act=rep-use]'); await wait(400);
console.log('active:', await page.$eval('#open-active', (e) => e.textContent), '| pool:', await page.$eval('#pool-count', (e) => e.textContent));
await page.screenshot({ path: 'shot-10-mygames.png', fullPage: true });
await page.click('[data-tab=train]'); await wait(400);
console.log('train note:', await page.$eval('#filter-note', (e) => e.hidden ? '(none)' : e.textContent), '| puzzle opening:', await page.evaluate(() => window.__bt.cur?.p.opening + ' / solver ' + window.__bt.cur?.p.color));
console.log('errors:', errors);
await b.close();
