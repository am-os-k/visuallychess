// Robustness (December 2026 bug check):
//  1. A backup from an older version, applied with its settings: settings it didn't have yet get their
//     defaults (the drills under More, the Legal moves switches), so nothing breaks until a reload.
//  2. Browser storage full: a result that can't be saved any more shows a notice in Stats and Settings
//     instead of being lost without a word; it goes away once saving works again.
//  3. A browser too old for Stockfish and Maia (no WebAssembly SIMD) says so instead of a cryptic error.
//  4. The puzzle counts come back the same after a filter is switched on and off again (pool() keeps
//     its last answers).
// Needs dist/ served on :8765.   node test-robust.mjs
import puppeteer from 'puppeteer-core';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
async function open({ before = null, tab = 'train' } = {}) {
  const ctx = await b.createBrowserContext();
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewport({ width: 1280, height: 900 });
  await page.evaluateOnNewDocument((t) => { try { if (!localStorage.getItem('bt.v1.tab')) localStorage.setItem('bt.v1.tab', t); } catch { /* */ } }, tab);
  if (before) await page.evaluateOnNewDocument(before);
  await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()), { timeout: 120000 });
  return { page, errors, close: () => ctx.close() };
}

// ------------------------------------------------- 1. older backup settings ---
{
  const { page, errors, close } = await open();
  // settings as a backup from before the drills and the game modes had them: no dr, pl without lm*
  const old = JSON.stringify({ app: 'visuallychess', kind: 'backup', format: 2, exported: '2026-12-08T10:00:00Z',
    settings: { plies: 8, board: 'blue', opPlies: 10, pl: { color: 'white', view: 'blind', elo: 'auto', mode: 'rated', tc: 'untimed', tcV: 1 },
      eg: { mode: 'blind', blind: { lo: 8, hi: null, mates: true, pieces: 0, type: 'any', level: 'easy', v: 2 } } },
    progress: { v: 2, attempts: [] } });
  await page.evaluate(() => window.__bt.showTab('settings'));
  await page.evaluate((t) => { document.getElementById('bk-paste').click(); document.getElementById('bk-text').value = t; document.getElementById('bk-text-ok').click(); }, old);
  await wait(200);
  await page.evaluate(() => { document.getElementById('bk-settings').checked = true; document.getElementById('bk-apply').click(); });
  await wait(300);
  const s = await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.settings')));
  check(s.plies === 8 && s.board === 'blue', 'the backup\'s own settings are applied', `${s.plies} ${s.board}`);
  check(s.opBin === 10 && s.opPlies === undefined && s.opRange?.lo === 9, 'older settings take today\'s form (opening length, range)', JSON.stringify([s.opBin, s.opPlies, s.opRange]));
  check(s.pl.lmCheck === true && s.pl.lmTake === true && s.pl.lmMate === false, 'Legal moves switches get their defaults', JSON.stringify(s.pl));
  check(s.dr?.cur === 'coord' && s.dr.colour?.time === 60, 'drill settings get their defaults', JSON.stringify(s.dr));
  await page.evaluate(() => { window.__bt.drills.select('colour'); window.__bt.showTab('drills'); document.getElementById('dr-start').click(); });
  await wait(200);
  check(await page.evaluate(() => window.__bt.drills.state.phase === 'run'), 'a drill starts after applying the older settings');
  await page.evaluate(() => window.__bt.showTab('games'));
  await page.evaluate(() => document.querySelector('#pl-view button[data-v=moves]').click());
  check(await page.evaluate(() => document.getElementById('pl-lm-check').checked && !document.getElementById('pl-lm-mate').checked), 'Games settings show the default switches');
  check(!errors.length, 'no page errors (older backup)', errors.join('; '));
  await close();
}

// ----------------------------------------------------------- 2. storage full ---
{
  const { page, errors, close } = await open();
  // fill the site's storage, leaving less room than the next save of the progress needs
  const left = await page.evaluate(() => {
    const p = localStorage.getItem('bt.v1.progress') || '';
    let lo = 0, hi = 12e6;
    while (hi - lo > 20) { const m = Math.floor((lo + hi) / 2); try { localStorage.setItem('zz.fill', 'x'.repeat(m)); lo = m; } catch { hi = m; } }
    localStorage.setItem('zz.fill', 'x'.repeat(lo));
    return p.length;
  });
  await page.evaluate(() => document.getElementById('btn-solution').click());   // a result to save
  await wait(200);
  await page.evaluate(() => window.__bt.showTab('stats'));
  const notice = await page.evaluate(() => !document.getElementById('bk-remind').hidden && document.getElementById('bk-remind-text').textContent);
  check(/storage .*full/.test(notice || ''), 'Stats: notice that storage is full', String(notice));
  check(await page.evaluate(() => document.getElementById('bk-remind-later').hidden), 'no "Not now" while storage is full');
  await page.evaluate(() => window.__bt.showTab('settings'));
  check(/storage .*full/.test(await page.$eval('#bk-summary', (e) => e.textContent)), 'Settings: the backup line says storage is full');
  check(await page.evaluate(() => window.__bt.progress.attempts.length === 1), 'the result is still there in the page', `stored before: ${left} chars`);
  // room again: the next save works and the notice goes
  await page.evaluate(() => { localStorage.removeItem('zz.fill'); window.__bt.showTab('train'); document.getElementById('btn-next').click(); document.getElementById('btn-solution').click(); });
  await wait(200);
  await page.evaluate(() => window.__bt.showTab('stats'));
  check(await page.evaluate(() => document.getElementById('bk-remind').hidden), 'notice gone once saving works again');
  check(await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.progress')).attempts.length === 2), 'both results saved once there is room');
  check(!errors.length, 'no page errors (storage full)', errors.join('; '));
  await close();
}

// -------------------------------------------------- 3. browser too old ---
{
  const { page, errors, close } = await open({ before: () => { WebAssembly.validate = () => false; }, tab: 'endgames' });
  await page.evaluate(() => window.__bt.showTab('endgames'));
  await page.waitForFunction(() => window.__bt.eg, { timeout: 30000 });
  // a move: Stockfish should answer, but can't here
  await page.evaluate(() => { const g = window.__bt.eg; document.getElementById('eg-move').value = g.ch.moves()[0]; document.getElementById('eg-move-form').requestSubmit(); });
  await page.waitForFunction(() => /Stockfish couldn't start/.test(document.getElementById('eg-result').textContent), { timeout: 15000 }).catch(() => {});
  const eg = await page.$eval('#eg-result', (e) => e.textContent);
  check(/Stockfish couldn't start: it needs a newer browser, at least Safari or iOS 16\.4/.test(eg), 'endgame: Stockfish says the browser is too old', eg);
  await page.evaluate(() => window.__bt.showTab('games'));
  await page.evaluate(() => document.getElementById('pl-new').click());
  await page.waitForFunction(() => /Couldn't load Maia/.test(document.getElementById('pl-dl').textContent), { timeout: 15000 }).catch(() => {});
  const pl = await page.$eval('#pl-dl', (e) => e.textContent);
  check(/Couldn't load Maia: it needs a newer browser/.test(pl), 'games: Maia says the browser is too old', pl);
  check(!errors.length, 'no page errors (old browser)', errors.join('; '));
  await close();
}

// ------------------------------------------------- 4. counts after a filter ---
{
  const { page, errors, close } = await open();
  await page.evaluate(() => window.__bt.tune('train', true));
  const count = () => page.$eval('#ss-count-train', (e) => e.textContent);
  const n0 = await count();
  await page.evaluate(() => document.querySelector('#set-themes button').click());
  const n1 = await count();
  await page.evaluate(() => document.querySelector('#set-themes button[aria-pressed=true]').click());
  const n2 = await count();
  await page.evaluate(() => document.querySelector('#set-side button[data-v=white]').click());
  const n3 = await count();
  await page.evaluate(() => document.querySelector('#set-side button[data-v=any]').click());
  const n4 = await count();
  check(n1 !== n0 && n2 === n0 && n3 !== n0 && n4 === n0, 'counts change with a filter and come back without it', [n0, n1, n2, n3, n4].join(' / '));
  check(!errors.length, 'no page errors (counts)', errors.join('; '));
  await close();
}

await b.close();
console.log(failures ? `${failures} failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
