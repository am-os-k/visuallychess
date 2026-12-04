// Endgame Defence box: Maia's rating = your highest / lowest rating vs Maia (or a fixed one); only the
// settings of the opponent you play are shown; Stockfish speeds match what blindfold games use.
// Games: Untimed is the default, also for older settings, until you pick a time control.
// Needs dist/ on :8765.   node test-egopp.mjs
import puppeteer from 'puppeteer-core';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage(); await page.setViewport({ width: 1280, height: 900 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
const ready = () => page.waitForFunction(() => window.__bt && window.__bt.cur, { timeout: 60000 });
await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' }); await ready();
// older settings: endgame Maia 'auto', a time control picked before December 2026; Maia games in three tracks
await page.evaluate(() => {
  const s = JSON.parse(localStorage.getItem('bt.v1.settings') || '{}');
  s.eg = { clock: 'game', secs: 15, inc: 0, speed: 300, tb: false, drillSecs: 30, mode: 'blind', opp: 'maia', maiaElo: 'auto' };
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
await page.click('[data-tab=endgames]'); await wait(500);
const st = () => page.evaluate(() => {
  const sel = document.getElementById('eg-maia-elo'), sp = document.getElementById('eg-speed');
  return { val: sel.value, o0: sel.options[0].textContent, o1: sel.options[1].textContent,
    maiaRow: !document.getElementById('eg-maia-row').hidden, speedRow: !document.getElementById('eg-speed-row').hidden,
    tbRow: !document.getElementById('eg-tb-row').hidden, speeds: [...sp.options].map((o) => o.textContent), speed: sp.value,
    name: document.getElementById('eg-opp-name').textContent };
});
let s = await st();
const r = await page.evaluate(() => { const m = window.__bt.progress.maia; return { blind: Math.round(m.blind.r), board32: Math.round(m['board:3+2'].r) }; });
const cl = (x) => Math.round(x / 10) * 10;
check(s.val === 'high' && s.o0 === `your highest vs Maia (${cl(r.blind)})` && s.o1 === `your lowest vs Maia (${cl(r.board32)})`,
  'old "auto" becomes highest; highest/lowest over the rated tracks (a casual-only track does not count)', JSON.stringify({ s, r }));
check(s.name === `Maia ${cl(r.blind)}`, 'name above the board: Maia at your highest rating', s.name);
check(s.maiaRow && !s.speedRow && !s.tbRow, 'Maia: only Maia\'s rating shown, no Stockfish speed or tablebase', JSON.stringify(s));
await page.select('#eg-maia-elo', 'low'); await wait(100);
check((await st()).name === `Maia ${cl(r.board32)}`, 'lowest picked: Maia at your lowest rating');
check(await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.settings')).eg.maiaElo) === 'low', 'choice saved');
await page.select('#eg-opp', 'stockfish'); await wait(100);
s = await st();
check(!s.maiaRow && s.speedRow && s.tbRow, 'Stockfish: speed and tablebase shown, no Maia rating', JSON.stringify(s));
check(JSON.stringify(s.speeds) === JSON.stringify(['fast (0.5 s)', 'strong (1 s)']) && s.speed === '500', 'blindfold speeds: 0.5 s and 1 s; old 0.3 s shows as 0.5 s', JSON.stringify(s.speeds) + ' ' + s.speed);
await page.click('#eb-start'); await wait(600);
const info = await page.$eval('#eg-info', (e) => e.textContent).catch(() => page.evaluate(() => document.body.innerText));
check(/Opponent: Stockfish, 0\.5 s per move/.test(info), 'during the game the same speed is named', (info.match(/Opponent:[^.]*\./) || [''])[0]);
await page.select('#eg-speed', '1000'); await wait(200);
const info2 = await page.evaluate(() => document.body.innerText);
check(/Opponent: Stockfish, 1 s per move/.test(info2), 'changing the speed updates it');
// Games: Untimed once for older settings; a picked time control is kept after that
await page.click('[data-tab=games]'); await wait(400);
const pressed = () => page.$eval('#pl-tc [aria-pressed=true]', (e) => e.dataset.v);
check(await pressed() === 'untimed', 'Games: older settings start on Untimed');
await page.click('#pl-tc [data-v="5+0"]'); await wait(200);
await page.reload({ waitUntil: 'networkidle0' }); await ready();
await page.click('[data-tab=games]'); await wait(400);
check(await pressed() === '5+0', 'Games: a time control you pick is kept');
check(errors.length === 0, 'no page errors', errors.join(' | '));
await b.close();
console.log(failures ? `${failures} failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
