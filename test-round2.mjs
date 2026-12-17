// December 2026, round 2: sticky "Settings · N puzzles" strip; themes, openings and blunderer
// rating for both Tactics and Opening (each mode its own choice, folded, chosen ones with Clear right
// above the choices); the filter note below the moves with game info on; no tactics from move 1; right-click arrows and auto-queen as general
// settings (off by default); Esc closes settings; endgames count illegal moves, Stockfish by
// default, no tablebase; trimmed Stats; sticky top bar (slides away on phones).
//   Needs dist/ on :8765.   node test-round2.mjs
import puppeteer from 'puppeteer-core';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage(); await page.setViewport({ width: 1280, height: 800 });
await page.evaluateOnNewDocument(() => { try { if (!localStorage.getItem('bt.v1.tab')) localStorage.setItem('bt.v1.tab', 'train'); } catch { /* */ } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const shown = (sel) => page.$eval(sel, (e) => e.checkVisibility()).catch(() => false);
const txt = (sel) => page.$eval(sel, (e) => e.innerText.trim());
const S = () => page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.settings') || '{}'));
await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()), { timeout: 60000 });

// strip: no "Your rating"; settings: "Settings · N puzzles", sticky under the top bar
check(!/Your rating/.test(await txt('#pane-train .pane-head')), 'strip without "Your rating"', await txt('#pane-train .pane-head'));
await page.click('.tune[data-tune=train]'); await wait(300);
const head = await txt('#pane-train .pane-head');
check(/^Settings · [\d,]+ puzzles$/.test(head.replace(/\s+/g, ' ')), 'settings strip: "Settings · N puzzles"', head);
await page.evaluate(() => window.scrollTo(0, 600)); await wait(300);
const pos = await page.evaluate(() => ({ head: document.querySelector('#pane-train .pane-head').getBoundingClientRect().top, bar: document.querySelector('.top').getBoundingClientRect().bottom }));
check(Math.abs(pos.head - pos.bar) < 2 && pos.bar > 0, 'scrolled: the top bar and the settings strip stay at the top', JSON.stringify(pos));
await page.keyboard.press('Escape'); await wait(200);
check(!(await shown('#ss-train')) && await shown('#move-form'), 'Esc closes the settings');
await page.evaluate(() => window.scrollTo(0, 0));

// tactics: themes folded, count changes, filter note in the settings with Clear
await page.click('.tune[data-tune=train]'); await wait(200);
check(!(await shown('#set-themes')) && !(await shown('#fam-list')), 'themes and openings start folded');
const n0 = Number((await txt('#ss-count-train')).replace(/\D/g, ''));
await page.click('#fold-themes summary'); await wait(200);
await page.click('#set-themes button[data-v="backRankMate"]'); await wait(400);
const n1 = Number((await txt('#ss-count-train')).replace(/\D/g, ''));
check(n1 > 0 && n1 < n0, 'picking a theme changes the count', `${n0} → ${n1}`);
check(/Training on: Back rank mate/.test(await txt('#theme-active')) && await shown('#theme-active [data-act=clear-themes]') && (await txt('#theme-note')) === '1 selected', 'chosen themes with Clear right above the chips; summary says 1 selected');
check((await txt('#fold-themes summary')).startsWith('Puzzle themes'), 'called "Puzzle themes"');
await page.click('#fold-open summary'); await wait(300);
const fam = await page.$eval('#fam-list [data-act=family]', (e) => e.dataset.v || e.dataset.name || e.textContent).catch(() => null);
await page.click('#fam-list [data-act=family]').catch(() => {}); await wait(400);
let s = await S();
check(s.tOpenFilter && s.tOpenFilter.kind === 'family' && !s.openFilter, 'tactics: opening filter of its own (tOpenFilter)', JSON.stringify(s.tOpenFilter) + ' ' + fam);
check(/Training on: Sicilian/.test(await txt('#open-active')), 'the chosen opening shows above the opening list');
await page.keyboard.press('Escape'); await wait(300);
check(!(await shown('#filter-note')), 'playing, game info off: no filter note');
const cur = await page.evaluate(() => ({ th: window.__bt.cur.p.themes, op: window.__bt.cur.p.opening }));
check(cur.th.includes('backRankMate'), 'the puzzle has the theme', JSON.stringify(cur));
await page.click('.tune[data-tune=train]'); await wait(200);
await page.click('#set-info'); await wait(100);
await page.click('[data-tune-done=train]'); await wait(300);
const order = await page.evaluate(() => { const f = document.getElementById('filter-note'), i = document.getElementById('info'), m = document.getElementById('moves');
  return { f: !!f.offsetHeight, after: !!(m.compareDocumentPosition(f) & 4), before: !!(f.compareDocumentPosition(i) & 4) }; });
check(order.f && order.after && order.before, 'game info on: filter note below the moves, above the info', JSON.stringify(order));
await page.click('#filter-note button'); await wait(300);
s = await S();
check(!s.themes.length && !s.tOpenFilter, 'Clear empties the tactics filters');
await page.click('.tune[data-tune=train]'); await wait(200); await page.click('#set-info'); await page.keyboard.press('Escape'); await wait(200);

// opening: its own themes, openings, blunderer rating; no "Solve as"; strip without the view
await page.$eval('#vis-menu [data-go=opening]', (e) => e.click()); await wait(400);
check(!/starting position|Your rating/.test(await txt('#r-plies')), 'opening strip: length only', await txt('#r-plies'));
await page.click('.tune[data-tune=train]'); await wait(200);
check(!(await shown('#set-side')) && await shown('#set-bmin'), 'opening settings: blunderer rating, no "Solve as"');
await page.$eval('#set-bmin', (e) => { e.value = '1800'; e.dispatchEvent(new Event('change')); }); await wait(300);
s = await S();
check(s.oBmin === 1800 && s.bmin === 1500, 'blunderer rating per mode', `${s.oBmin} / ${s.bmin}`);
await page.$eval('#set-bmin', (e) => { e.value = '1500'; e.dispatchEvent(new Event('change')); }); await wait(200);
await page.$eval('#fold-themes', (e) => { e.open = true; }); await wait(200);
await page.click('#set-themes button'); await wait(300);
s = await S();
check(s.oThemes.length === 1 && !s.themes.length, 'opening themes are their own (oThemes)', JSON.stringify(s.oThemes));
await page.click('#theme-active [data-act=clear-themes]'); await wait(300);
check(!(await S()).oThemes.length, 'Clear in Puzzle themes empties them');
// no puzzles: the message suggests other lengths
await page.$eval('#set-bmin', (e) => { e.value = '3100'; e.dispatchEvent(new Event('change')); }); await wait(400);
await page.keyboard.press('Escape'); await wait(300);
check(/another game length/.test(await txt('#status')), 'no puzzles: tip about the game length', await txt('#status'));
await page.click('#go-settings'); await wait(200);
await page.$eval('#set-bmin', (e) => { e.value = '1500'; e.dispatchEvent(new Event('change')); }); await wait(400);
await page.keyboard.press('Escape'); await wait(300);

// tactics never start from the initial position
const fromStart = await page.evaluate(() => { let n = 0; for (const h of [6, 12, 20]) for (const p of window.__bt.pool(h, null, false, undefined, 'tactics')) if (p.ply <= h) n++; return n; });
check(fromStart === 0, 'tactics: no puzzle shown from the starting position', String(fromStart));

// general settings: arrows and auto-queen, both off
await page.click('[data-tab=settings]'); await wait(300);
check(!(await page.$eval('#set-arrows', (e) => e.checked)) && !(await page.$eval('#set-autoq', (e) => e.checked)), 'arrows and auto-queen off by default');
check(await page.evaluate(() => window.__bt.board.state.drawable.enabled) === false, 'no drawing on the boards');
await page.click('#set-arrows'); await wait(100);
check(await page.evaluate(() => window.__bt.board.state.drawable.enabled) === true, 'switched on: drawing allowed');
await page.click('#set-arrows');
// Stats: no recent puzzles, no data box, no ply check, no "Blindfold, untimed"
await page.click('[data-tab=stats]'); await wait(400);
const st = await page.evaluate(() => ({ recent: !!document.getElementById('recent'), thcur: !!document.getElementById('th-cur'),
  perf: /Performance =/.test(document.getElementById('pane-stats').textContent), data: /Your data/.test(document.getElementById('pane-stats').textContent),
  untimed: /Blindfold, untimed/.test(document.getElementById('st-maia').textContent) }));
check(!st.recent && !st.thcur && !st.perf && !st.data && !st.untimed, 'Stats trimmed', JSON.stringify(st));

// endgame: Stockfish by default, no tablebase, illegal moves counted
await page.click('[data-tab=endgames]');
await page.waitForFunction(() => window.__bt.eg && !window.__bt.eg.thinking, { timeout: 30000 });
check((await S()).eg.opp === 'stockfish' && !(await page.$('#eg-tb')), 'endgame: Stockfish, no tablebase option');
// Give up shows only after your first move: play one legal move that doesn't end the game, wait for the reply
const egFirstMove = async (pg) => {
  const san = await pg.evaluate(() => { const ch = window.__bt.eg.ch;
    return ch.moves().find((m) => { ch.move(m); const over = ch.isGameOver(); ch.undo(); return !over; }); });
  await pg.$eval('#eg-move', (e, v) => { e.value = v; e.form.requestSubmit(); }, san);
  await pg.waitForFunction(() => window.__bt.eg.moves > 0 && !window.__bt.eg.thinking, { timeout: 20000 });
  if (await pg.evaluate(() => window.__bt.eg.alert)) await pg.$eval('#eg-continue', (e) => e.click());   // the move gave away the win
};
await page.type('#eg-move', 'Ka1a1'); await page.keyboard.press('Enter'); await wait(100);
await page.$eval('#eg-move', (e) => { e.value = ''; });
const bad = await page.evaluate(() => { const g = window.__bt.eg; const ch = g.ch;
  const sq = 'abcdefgh'.split('').flatMap((f) => '12345678'.split('').map((r) => f + r));
  const t = sq.find((x) => !ch.get(x)) ; return { t }; });
await page.type('#eg-move', `K${bad.t}`); await page.keyboard.press('Enter'); await wait(150);
const g1 = await page.evaluate(() => ({ bad: window.__bt.eg.bad, note: document.getElementById('eg-note').textContent }));
check(g1.bad >= 1 && /illegal moves: \d/.test(g1.note), 'an illegal move is counted', JSON.stringify(g1));
check(await page.$eval('#eg-giveup', (e) => e.hidden), 'endgame: no Give up before your first legal move');
await egFirstMove(page);
check(!(await page.$eval('#eg-giveup', (e) => e.hidden)), 'endgame: Give up shows after your first move');
await page.click('#eg-giveup'); await wait(300);
check(/illegal move/.test(await txt('#eg-result')), 'the result names the illegal moves', await txt('#eg-result'));

// phone: the top bar slides away when scrolling down, back when scrolling up
await page.setViewport({ width: 390, height: 700, isMobile: true, hasTouch: true }); await wait(300);
await page.click('[data-tab=settings]'); await wait(300);
await page.evaluate(() => window.scrollTo(0, 400)); await wait(400);
const away = await page.evaluate(() => document.querySelector('.top').classList.contains('away'));
await page.evaluate(() => window.scrollTo(0, 250)); await wait(400);
const back = await page.evaluate(() => !document.querySelector('.top').classList.contains('away'));
check(away && back, 'phone: top bar away on the way down, back on the way up', JSON.stringify({ away, back }));
check(errors.length === 0, 'no page errors', errors.join(' | '));
await b.close();
console.log(failures ? `${failures} failure(s)` : 'all round-2 tests passed');
process.exit(failures ? 1 : 0);
