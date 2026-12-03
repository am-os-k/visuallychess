import puppeteer from 'puppeteer-core';
const port = process.argv[2] || '8766';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--enable-precise-memory-info', '--js-flags=--expose-gc'] });
const page = await b.newPage();
const cdp = await page.createCDPSession();
// phone-like CPU
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
await page.setViewport({ width: 390, height: 844, isMobile: true });
const t0 = Date.now();
await page.goto(`http://localhost:${port}/`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__bt && window.__bt.cur, { timeout: 120000 });
const tLoad = Date.now() - t0;
await page.evaluate(() => window.gc && window.gc());
const heap = await page.evaluate(() => performance.memory.usedJSHeapSize / 1e6);
const timings = await page.evaluate(() => {
  const t = (f) => { const s = performance.now(); f(); return Math.round(performance.now() - s); };
  return { pool: t(() => window.__bt.pool()), next: t(() => document.getElementById('btn-solution').click()) };
});
const tSet = Date.now(); await page.click('[data-tab=settings]'); await page.waitForFunction(() => document.getElementById('pool-count').textContent.length > 0); const settingsMs = Date.now() - tSet;
console.log(`4x-throttled phone: ready in ${tLoad} ms, JS heap ${heap.toFixed(0)} MB, pool() ${timings.pool} ms, open settings ${settingsMs} ms`);
await b.close();
