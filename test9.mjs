import puppeteer from 'puppeteer-core';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage();
await page.evaluateOnNewDocument(() => { try { localStorage.setItem('bt.v1.tab', 'train'); } catch { /* */ } });
await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
await page.click('#info'); // move focus away from the input
const sol = await page.evaluate(() => window.__bt.cur.p.solution[0]);
await page.keyboard.type(sol.replace(/[+#]/g, ''));
console.log('typed while unfocused ->', await page.$eval('#move-in', (e) => e.value), '| expected', sol);
await page.keyboard.press('Escape');
console.log('after Escape ->', JSON.stringify(await page.$eval('#move-in', (e) => e.value)));
await b.close();
