import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], headless: 'new' });
const page = await b.newPage();
await page.evaluateOnNewDocument(() => { try { localStorage.setItem('bt.v1.tab', 'train'); } catch { /* */ } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.setViewport({ width: 1200, height: 800 });
await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
console.log('v2 file decoded, pool size:', await page.evaluate(() => window.__bt.pool().length));
// play 12 puzzles: alternate solve / fail, to fill theme stats
for (let i = 0; i < 12; i++) {
  const sol = await page.evaluate(() => window.__bt.cur.p.solution);
  if (i % 3 === 2) { await page.click('#btn-solution'); }
  else for (let k = 0; k < sol.length; k += 2) {
    await page.$eval('#move-in', (e) => { e.value = ''; e.focus(); });
    await page.type('#move-in', sol[k]); await page.keyboard.press('Enter');
    await new Promise((r) => setTimeout(r, 420));
  }
  await new Promise((r) => setTimeout(r, 150));
  await page.click('#btn-next'); await new Promise((r) => setTimeout(r, 250));
}
await page.click('[data-tab=stats]'); await new Promise((r) => setTimeout(r, 300));
await page.$eval('#th-cur', (e) => { e.checked = false; e.dispatchEvent(new Event('change')); });
console.log('theme rows:', await page.$$eval('#th-body tr', (rs) => rs.slice(0, 4).map((r) => r.textContent)));
await page.screenshot({ path: 'shot-8-stats.png', fullPage: true });
const firstBtn = await page.$('#th-body button.practice');
if (firstBtn) { await firstBtn.click(); await new Promise((r) => setTimeout(r, 400)); }
console.log('filter note:', await page.$eval('#filter-note', (e) => e.hidden ? '(hidden)' : e.textContent));
console.log('current puzzle themes:', await page.evaluate(() => window.__bt.cur && window.__bt.cur.p.themes));
// offline: service worker should serve everything
const sw = await page.evaluate(async () => { const r = await navigator.serviceWorker.ready; return !!r.active; });
await page.reload({ waitUntil: 'networkidle0' });
await page.setOfflineMode(true);
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()), { timeout: 8000 }).then(() => console.log('offline reload works; sw active:', sw)).catch(() => console.log('offline reload FAILED'));
await page.setOfflineMode(false);
console.log('errors:', errors.filter((e) => !e.includes('ERR_INTERNET_DISCONNECTED')));
await b.close();
