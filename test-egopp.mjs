// Endgame settings: Maia's rating = your rating vs Maia (or a fixed one); Stockfish always 1.2 s per
// move (no speed or tablebase choice); new difficulty bands.
// Games: untimed and blindfold only (December 2026).
// Needs dist/ on :8765.   node test-egopp.mjs
import puppeteer from 'puppeteer-core';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage(); await page.setViewport({ width: 1280, height: 900 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
const ready = () => page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()), { timeout: 60000 });
await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' }); await ready();
// older settings: endgame Maia 'auto', a time control picked before December 2026; Maia games in three tracks
await page.evaluate(() => {
  const s = JSON.parse(localStorage.getItem('bt.v1.settings') || '{}');
  s.eg = { clock: 'game', secs: 15, inc: 0, speed: 300, tb: false, drillSecs: 30, mode: 'blind', opp: 'maia', oppV: 1, maiaElo: 'auto', blind: { lo: 5, hi: null, mates: true, pieces: 8, type: 'any', level: 'easy' } };
  s.pl = { color: 'random', view: 'blind', elo: 'auto', mode: 'rated', tc: '3+2' };
  localStorage.setItem('bt.v1.settings', JSON.stringify(s));
  const p = JSON.parse(localStorage.getItem('bt.v1.progress')) || JSON.parse(JSON.stringify(window.__bt.progress));
  let t = Date.now() - 100000;
  const game = (view, tc, elo, score, rated = true) => ({ u: `g${t}`, t: t++, color: 'white', view, ...(tc ? { tc } : {}), elo, score, reason: 'x', plies: 40, peeks: 0, rated });
  const R = (r) => ({ r, rd: 120, vol: 0.06 });
  p.maia = { blind: R(1654), board: R(1500), 'board:3+2': R(1377), 'blind:5+0': R(1900),
    games: [game('blind', null, 1500, 1), game('blind', null, 1600, 1), game('board', '3+2', 1500, 0), game('board', '3+2', 1400, 0), game('blind', '5+0', 1500, 1, false)] };
  localStorage.setItem('bt.v1.progress', JSON.stringify(p));
});
await page.reload({ waitUntil: 'networkidle0' }); await ready();
await page.click('[data-tab=endgames]'); await wait(2500);
const st = () => page.evaluate(() => {
  const sel = document.getElementById('eg-maia-elo');
  return { val: sel.value, o0: sel.options[0].textContent, o1: sel.options[1].textContent,
    maiaRow: !document.getElementById('eg-maia-row').hidden, speedRow: !!document.getElementById('eg-speed'),
    tbRow: !!document.getElementById('eg-tb-row'),
    name: document.getElementById('eg-opp-name').textContent };
});
let s = await st();
const r = await page.evaluate(() => { const m = window.__bt.progress.maia; return { blind: Math.round(m.blind.r) }; });
const cl = (x) => Math.round(x / 10) * 10;
check(s.val === 'mine' && s.o0 === `your rating vs Maia (${cl(r.blind)})` && s.o1 === '600',
  'old "auto" becomes "your rating vs Maia": the untimed blindfold rating (timed and board tracks are parked)', JSON.stringify({ s, r }));
check(s.name === `Maia ${cl(r.blind)}`, 'name above the board: Maia at your rating', s.name);
check(s.maiaRow && !s.speedRow && !s.tbRow, 'Maia: only Maia\'s rating shown, no Stockfish speed or tablebase', JSON.stringify(s));
const eb = await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.settings')).eg.blind);
check(eb.level === 'easy' && eb.lo === 8 && eb.hi == null && eb.mates && eb.pieces === 0 && eb.v === 2, 'old Easy (+5, up to 8 pieces) becomes the new Easy band (+8 or mate, any pieces)', JSON.stringify(eb));
await page.select('#eg-maia-elo', '1200'); await wait(100);
check((await st()).name === 'Maia 1200', 'a fixed rating applies to the untouched position on the board');
check(await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.settings')).eg.maiaElo) === 1200, 'choice saved');
await page.select('#eg-opp', 'stockfish'); await wait(100);
s = await st();
check(!s.maiaRow && !s.speedRow && !s.tbRow && s.name === 'Stockfish', 'Stockfish: no speed or tablebase options (always 1.2 s), no Maia rating', JSON.stringify(s));
check(!(await page.$eval('#eg-info', (e) => e.textContent)).trim(), 'position info off by default');
await page.$eval('#eb-info', (e) => e.click()); await wait(100);
await page.evaluate(() => { window.__bt.tune('endgames', false); window.__bt.egNew(); }); await wait(800);
const info = await page.$eval('#eg-info', (e) => e.textContent);
check(/Opponent: Stockfish, 1\.2 s per move/.test(info), 'with info on: Stockfish, 1.2 s per move', (info.match(/Opponent:[^.]*\.\d s[^.]*\./) || [''])[0]);
await page.select('#eb-level', 'hard'); await wait(800);
const hard = await page.evaluate(() => window.__bt.eg.pos.eval);
check(hard >= 2 && hard <= 4, 'Hard: an untouched position is replaced by one from +2 to +4', String(hard));
check(/^Hard ·/.test(await page.$eval('#eg-head', (e) => e.textContent)), 'top line follows');
// Games: untimed and blindfold only (clock and board parked); stored choices are kept
await page.click('[data-tab=games]'); await wait(400);
check(!(await page.$eval('#pl-tc', (e) => !!e.offsetHeight)) && !(await page.$eval('#pl-view [data-v=board]', (e) => !!e.offsetHeight)), 'Games: no time controls, no board view');
check(await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.settings')).pl.tcV === 1), 'Games: settings upgraded once');
check(errors.length === 0, 'no page errors', errors.join(' | '));
await b.close();
console.log(failures ? `${failures} failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
