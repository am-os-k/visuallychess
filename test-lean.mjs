// The lean app (src/features.js with speed endgames, game imports, and Maia's clock and board view
// parked; miniatures came back as More → Memorisation in December 2026, see test-memo.mjs; since December 2026 each section's settings sit behind its icon):
// what is shown, what isn't, and that the remaining modes still start. Screenshots: shot-lean-*.png
//   node test-lean.mjs            (with dist/ served on :8765)
import puppeteer from 'puppeteer-core';
import { FEATURES } from './src/features.js';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage();
const errors = [], hosts = new Set(), requested = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('request', (r) => { const u = new URL(r.url()); hosts.add(u.host); requested.push(u.pathname); });
let fails = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) fails++; };
const shown = (sel) => page.$eval(sel, (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length)).catch(() => false);

// A user who had used the parked parts before: their settings must survive untouched.
await page.goto('http://localhost:8765/', { waitUntil: 'domcontentloaded' });
await page.evaluate(() => {
  localStorage.setItem('bt.v1.settings', JSON.stringify({ gmSection: 'mini', eg: { mode: 'speed', clock: 'game', secs: 15, inc: 0, speed: 300, tb: false, drillSecs: 30 },
    rep: { site: 'lichess', user: 'someone', speeds: ['blitz'], max: 100, total: 3, entries: [{ color: 'white', name: 'Italian Game', games: 3 }], selected: ['white|Italian Game'], level: 'variation', side: 'mine' },
    openFilter: { kind: 'rep' } }));
});
await page.setViewport({ width: 1280, height: 860 });
await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
check(FEATURES.speedEndgames === false && FEATURES.gameImport === false && FEATURES.maiaClock === false && FEATURES.maiaBoard === false, 'features.js: the four still parked');
check(!(await shown('#filter-note')) || !/openings from/.test(await page.$eval('#filter-note', (e) => e.textContent)), 'old "my games" opening filter no longer applies');
check((await page.evaluate(() => window.__bt.pool().length)) > 1000, 'tactics pool is the full set again');
await page.screenshot({ path: 'shot-lean-1-tactics.png' });

// Opening tab is still there
await page.$eval('#vis-menu [data-go=opening]', (e) => e.click()); await wait(500);
check(!(await shown('#op-view')), 'Opening tab: view and length hidden until the settings icon');
await page.click('.tune[data-tune=train]'); await wait(300);
check(await shown('#op-view') && await shown('#op-view-seg') && !(await shown('#move-form')), 'Opening settings: view and length shown instead of the move box');
await page.$eval('#fold-open', (e) => { e.open = true; }); await wait(200);   // the opening filter is folded
check(!(await shown('[data-act=mode][data-v=games]')), 'Opening settings: no "My games" in Openings');
check(await shown('[data-act=mode][data-v=explorer]'), 'Opening settings: Families / Moves still there');
check(!(await page.$eval('#fam-list', (e) => e.textContent)).includes("someone's openings"), 'Opening settings: no "From your games" row');
await page.click('[data-tune-done=train]'); await wait(200);
check(await shown('#move-form') && !(await shown('#op-view')), 'Done: back to the puzzle');
check((await page.evaluate(() => window.__bt.cur && window.__bt.cur.mode)) === 'opening', 'Opening tab: an opening puzzle is set');

// Endgame: blindfold only
await page.click('[data-tab=endgames]'); await wait(2500);
const eg0 = await page.evaluate(() => { const g = window.__bt.eg; return g && { blind: g.blind, timed: g.timed, src: g.pos.src }; });
check(eg0 && eg0.blind && !eg0.timed && eg0.src === 'puzzle', 'Endgame: a winning ending is ready when the tab opens');
check(/Easy/.test(await page.$eval('#eg-head', (e) => e.textContent)), 'Endgame: top line names the difficulty');
await page.click('.tune[data-tune=endgames]'); await wait(300);
check(!(await shown('#eg-mode')), 'Endgame: no Speed | Blindfold switch');
check(await shown('#eg-blindbox'), 'Endgame: winning endings box shown');
check(!(await shown('#eg-scan')), 'Endgame: no bullet-game scan');
check(await shown('#eg-drills'), 'Endgame: drills shown');
check(!(await shown('input[name=eg-clock]')) && !(await shown('#eg-drill-secs')), 'Endgame: no clock settings');
check(await shown('#eg-opp'), 'Endgame: opponent choice (Stockfish / Maia) shown');
check(!(await page.$('#eb-start')) && !/Start a winning/.test(await page.$eval('#ss-endgames', (e) => e.textContent)), 'Endgame settings: no start button (a position starts by itself, and an untouched one follows changed settings)');
await page.screenshot({ path: 'shot-lean-2-endgame.png', fullPage: true });
await page.evaluate(() => { window.__bt.tune('endgames', false); window.__bt.egNew(); }); await wait(2500);
const eg = await page.evaluate(() => { const g = window.__bt.eg; return g && { blind: g.blind, timed: g.timed }; });
check(eg && eg.blind && !eg.timed, 'Endgame: a puzzle ending starts blindfold and untimed');
check((await page.$eval('#eg-opp-name', (e) => e.textContent)) === 'Stockfish', 'Endgame: board label names the opponent');
check(!(await shown('#ss-endgames')), 'Endgame: starting closes the settings');
await page.click('.tune[data-tune=endgames]'); await wait(300);
await page.click('[data-drill=KRK]'); await wait(3000);
check(!(await shown('#ss-endgames')), 'Endgame: a drill starts at once and closes the settings');
const dr = await page.evaluate(() => { const g = window.__bt.eg; return g && { drill: g.pos.drill, blind: g.blind, timed: g.timed }; });
check(dr && dr.drill === 'KRK' && dr.blind && !dr.timed, 'Endgame: a drill starts blindfold and untimed');
await page.screenshot({ path: 'shot-lean-3-drill.png' });

// Games: Play Maia only
await page.click('[data-tab=games]'); await wait(800);
check(!(await shown('#gm-section')), 'Games: no Miniatures | Play Maia switch');
check(await shown('#pl-head') && await shown('#pl-box') && !(await shown('#ss-games')), 'Games: Play Maia shown, settings closed');
check(await page.$$eval('#pl-view button', (bs) => bs.filter((b) => b.offsetHeight).map((b) => b.dataset.v).join()) === 'round,blind,moves,keys', 'Games: the four modes on the main view');
await page.click('.tune[data-tune=games]'); await wait(300);
check(await shown('#pl-color') && !(await shown('#pl-tc')) && !(await shown('#pl-view [data-v=board]')), 'Games settings: colour, no time controls, no normal-board mode');
await page.click('.tune[data-tune=games]'); await wait(200);
check(!(await shown('#gm-listbox')) && !(await shown('#gm-boardbox')), 'Games: no memorisation list or board');
check(await shown('#pl-board'), 'Games: Maia board shown');
await page.screenshot({ path: 'shot-lean-4-games.png', fullPage: true });

// Settings: general only (no board), privacy without imports
await page.click('[data-tab=settings]'); await wait(500);
check(!(await shown('#board')) && !(await shown('#open-box')) && !(await shown('#set-plies')), 'Settings: no board, no section settings');
check(!(await page.$$eval('#privacy-box li', (ls) => ls.some((l) => l.offsetHeight && /Loading your games/.test(l.textContent)))), 'Settings: privacy list without game loading');
await page.screenshot({ path: 'shot-lean-5-settings.png', fullPage: true });

// Stored choices for the parked parts are kept
const st = await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.settings')));
check(st.gmSection === 'mini' && st.eg.mode === 'speed' && st.rep?.user === 'someone', 'stored settings of parked features kept');
check(!requested.some((p) => p.endsWith('/games.json')), 'games.json only loaded when Memorisation opens');
// (and jsDelivr for the engines' files, src/cdn.js)
check([...hosts].filter(Boolean).every((h) => h === 'localhost:8765' || h === 'cdn.jsdelivr.net'), `only this site and jsDelivr contacted (${[...hosts].filter(Boolean).join(', ')}; data: URLs aside)`);
const csp = await page.$eval('meta[http-equiv="Content-Security-Policy"]', (m) => m.content).catch(() => '');
// lichess.org stays for "Log in with Lichess" (src/features.js lichessLogin), cdn.jsdelivr.net for the
// engines' files (src/cdn.js), api.chess.com goes
check(!csp || (/connect-src 'self' https:\/\/lichess\.org https:\/\/cdn\.jsdelivr\.net( https:\/\/[^ ;]+)?;/.test(csp) && !/chess\.com/.test(csp)),
  'CSP: only lichess.org (for the login), cdn.jsdelivr.net (engines) and the sync function, no api.chess.com');

// Phone layout, light and dark
await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()), { timeout: 20000 });
for (const scheme of ['light', 'dark']) {
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]);
  for (const t of ['endgames', 'games']) {
    await page.click(`[data-tab=${t}]`); await wait(700);
    await page.screenshot({ path: `shot-lean-6-phone-${t}-${scheme}.png`, fullPage: true });
  }
}
check(!errors.length, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
console.log(fails ? `${fails} check(s) failed` : 'all checks passed');
await b.close();
process.exit(fails ? 1 : 0);
