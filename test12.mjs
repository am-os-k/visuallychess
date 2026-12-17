// Privacy checks: offline mode blocks imports; the page never requests any other host on load.
import puppeteer from 'puppeteer-core';
import { lichessUser } from './testlib.mjs';
import { FEATURES } from './src/features.js';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage();
await page.evaluateOnNewDocument(() => { try { localStorage.setItem('bt.v1.tab', 'train'); } catch { /* */ } });
const hosts = new Set(); const csp = [];
page.on('request', (r) => hosts.add(new URL(r.url()).host));
page.on('console', (m) => { if (/Content Security Policy/.test(m.text())) csp.push(m.text()); });
await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
await page.$eval('#vis-menu [data-go=opening]', (e) => e.click()); await wait(500);
for (const t of ['blind', 'endgames', 'games', 'stats', 'settings']) { await page.click(`[data-tab=${t}]`); await wait(500); }
console.log('hosts contacted while using every tab:', [...hosts]);
await page.$eval('#set-offline', (e) => e.click()); await wait(200);
if (FEATURES.gameImport) {
  await page.click('[data-act=mode][data-v=games]'); await wait(200);
  await page.type('#rep-user', lichessUser()); await page.click('#rep-import'); await wait(800);
  console.log('import in offline mode ->', await page.$eval('#rep-msg', (e) => e.textContent));
} else console.log('game import parked; CSP connect-src:', (await page.$eval('meta[http-equiv="Content-Security-Policy"]', (m) => m.content)).match(/connect-src [^;]*/)[0]);
console.log('tablebase default:', await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.settings'))?.eg?.tb));
console.log('CSP violations:', csp.length ? csp : 'none');
await b.close();
