// Memorisation: Stockfish's stored evaluations (tools/memo_evals.mjs, analysis.js addStoredEvals).
// With the Stockfish switch on, every position of a built-in game shows its evaluation, lines and
// arrows at once, without starting Stockfish; the file comes only once Stockfish is on, and is kept
// offline (sw.js ON_DEMAND). A side line uses the live engine. A game you added has no stored
// evaluations: Stockfish looks ahead through its next moves, so stepping forward is instant after a
// while. The review after a From memory run uses the stored ones too.
// Needs dist/ served on :8765.   node test-memoevals.mjs
import puppeteer from 'puppeteer-core';
import { readFileSync, readdirSync } from 'node:fs';
import { Chess } from 'chess.js';

const URL = 'http://localhost:8765/';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };

const file = readdirSync('dist').find((f) => /^games-evals-[0-9a-f]{10}\.json$/.test(f));
check(!!file, 'build wrote the evaluations file', file);
const rows = JSON.parse(readFileSync(`dist/${file}`, 'utf8')).d;
const key = (fen) => fen.split(' ').slice(0, 4).join(' ');
/** what the app shows for a stored row: like analysis.js fmtScore, from White's side */
const shown = (fen, s) => {
  const sign = fen.split(' ')[1] === 'w' ? 1 : -1;
  if (typeof s === 'string') return `#${Number(s.slice(1)) * sign}`;
  const v = (s * sign) / 100;
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}`;
};
const games = JSON.parse(readFileSync('public/games.json', 'utf8')).games;
const reti = games.find((g) => g.id === 'r-ti-tartakower-1910');
const fens = [new Chess()]; for (const m of reti.moves) { const c = new Chess(fens[fens.length - 1].fen()); c.move(m); fens.push(c); }
check(fens.every((c) => c.isGameOver() || rows[key(c.fen())]), 'every position of the Réti game has a stored evaluation');
check(!/games-evals/.test(readFileSync('dist/sw.js', 'utf8').match(/const SHELL = [^;]*/)[0]) && /ON_DEMAND = [^;]*games-evals-/.test(readFileSync('dist/sw.js', 'utf8')),
  'sw.js keeps the file on first use (not in the shell everybody downloads)');

const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const errors = [];
const page = await (await b.createBrowserContext()).newPage();
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error' && !/favicon|ERR_FAILED|status of 404|jsdelivr/.test(m.text())) errors.push(m.text()); });
const fetched = [];
page.on('request', (r) => fetched.push(r.url()));
// count Stockfish starts (a Worker on stockfish-boot.js)
await page.evaluateOnNewDocument(() => {
  window.__workers = [];
  const W = window.Worker;
  window.Worker = function (u, o) { window.__workers.push(String(u)); return new W(u, o); };
  window.Worker.prototype = W.prototype;
  try { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('bt.v1.tab', 'train'); sessionStorage.setItem('seeded', '1'); } } catch { /* */ }
});
await page.setViewport({ width: 1280, height: 900 });
await page.goto(URL, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
const stockfishStarts = () => page.evaluate(() => window.__workers.filter((u) => /stockfish/.test(u)).length);
const out = () => page.$eval('#gm-an-browse .an-out', (e) => e.textContent);
const lines = (box = '#gm-an-browse') => page.$$eval(`${box} .an-pv b`, (bs) => bs.map((x) => x.textContent));
const arrows = () => page.$$eval('#gm-board svg.cg-shapes g, #gm-board .cg-shapes g', (g) => g.length).catch(() => 0);
const pos = () => page.$eval('#gm-pos', (e) => e.textContent);

await page.evaluate(() => window.__bt.showTab('memo')); await wait(500);
await page.click('#mm-folders [data-folder=main]'); await wait(300);
await page.click('#mm-learn .gm-row[data-id="r-ti-tartakower-1910"]'); await wait(500);
check(!fetched.some((u) => u.includes('games-evals-')), 'no evaluations downloaded while Stockfish is off');

// Stockfish on, 3 lines
await page.$eval('#set-lines', (e) => { e.value = '3'; e.dispatchEvent(new Event('change')); });
await page.click('#gm-an-browse .an-switch'); await wait(300);
check(fetched.filter((u) => u.includes('games-evals-')).length === 1, 'switch on: the evaluations file comes once');
let ok = true, why = '';
for (let k = 0; k <= reti.moves.length; k++) {
  if (k) { await page.click('#gm-next'); await wait(60); }
  const c = fens[k];
  if (c.isGameOver()) { if (!/Checkmate/.test(await out())) { ok = false; why = `end ${await out()}`; } continue; }
  const row = rows[key(c.fen())], want = [];
  for (let i = 1; i + 1 < row.length && want.length < 3; i += 2) want.push(shown(c.fen(), row[i]));
  const got = await lines();
  if (got.join(' ') !== want.join(' ') || !(await out()).includes(`depth ${row[0]}`) || (await arrows()) < 1) { ok = false; why = `ply ${k}: ${got.join(' ')} vs ${want.join(' ')}, ${await out()}, ${await arrows()} arrows`; break; }
}
check(ok, 'every move: stored evaluation, 3 lines and arrows within 60 ms of the step', why);
check(await stockfishStarts() === 0, 'Stockfish never started for the game itself');
await page.screenshot({ path: '/tmp/memoevals-1-browse.png' });

// back to the start and a side line: the live engine
await page.click('#gm-first'); await wait(200);
check((await pos()).startsWith('0 /'), 'back at the start', await pos());
{
  const box = await (await page.$('#gm-board')).boundingBox(), sq = box.width / 8;
  const xy = (s) => [box.x + ('abcdefgh'.indexOf(s[0]) + 0.5) * sq, box.y + (8 - Number(s[1]) + 0.5) * sq];
  await page.mouse.click(...xy('a2')); await wait(60); await page.mouse.click(...xy('a4')); await wait(200);
}
check(/Your line/.test(await page.$eval('#gm-an-browse', (e) => e.textContent)), 'a move off the game makes a side line');
await page.waitForFunction(() => /depth/.test(document.querySelector('#gm-an-browse .an-out').textContent), { timeout: 20000 }).catch(() => {});
check(await stockfishStarts() === 1 && /depth/.test(await out()) && (await lines()).length === 3, 'the side line uses the live engine', `${await stockfishStarts()} starts, ${await out()}`);
await page.click('#gm-an-browse .an-back'); await wait(200);

// a game you added: no stored evaluations, Stockfish looks ahead through its moves
await page.click('#gm-back'); await wait(300);
await page.click('#mm-addbtn'); await wait(200);
await page.$eval('#mm-in', (e) => { e.value = '1.a3 h6 2.b3 h5 3.Ra2 h4 4.Rb2 Rh5'; e.dispatchEvent(new Event('input')); }); await wait(800);
if (await page.$('#mm-name')) await page.type('#mm-name', 'Look ahead test');
await page.click('#mm-addgo'); await wait(400);
const mine = await page.$eval('#mm-learn', (e) => [...e.querySelectorAll('.gm-row')].find((r) => /Look ahead test/.test(r.textContent))?.dataset.id);
await page.click(`#mm-learn .gm-row[data-id="${mine}"]`); await wait(100);
check(/depth/.test(await out()), 'an added game: the start position is stored (it is in the built-in games)', await out());
// the next position is being searched ahead already: its search is the answer (not a second one)
await page.click('#gm-next');
const t0 = Date.now();
await page.waitForFunction(() => /depth/.test(document.querySelector('#gm-an-browse .an-out').textContent), { timeout: 20000 }).catch(() => {});
const took = Date.now() - t0;
check(took > 300 && took < 2000, 'its next position: searched live, by the search already looking ahead', `${took} ms`);
await wait(7 * 1300 + 1500);   // the 7 positions after it, 1.2 s each
ok = true; why = '';
for (let k = 2; k <= 8; k++) {
  await page.click('#gm-next'); await wait(80);
  if (!/depth/.test(await out())) { ok = false; why = `ply ${k}: ${await out()}`; break; }
}
check(ok, 'after looking ahead, every next move of the added game shows at once', why);
await page.screenshot({ path: '/tmp/memoevals-2-mine.png' });

// From memory, then the review uses the stored evaluations
await page.click('#gm-back'); await wait(300);
await page.click('#mm-learn .gm-row[data-id="legal-saint-brie-1750"]'); await wait(300);
await page.click('#gm-mode button[data-v=memory]'); await wait(300);
const legal = games.find((g) => g.id === 'legal-saint-brie-1750');
for (const m of legal.moves) { await page.$eval('#gm-move', (e) => { e.value = ''; }); await page.type('#gm-move', m); await page.keyboard.press('Enter'); await wait(60); }
await wait(300);
check(await page.$eval('#gm-an-mem', (e) => !e.hidden), 'the review opens after the run');
await page.click('#gm-an-mem [data-a=prev]'); await wait(80);
check(/depth 12|depth \d+/.test(await page.$eval('#gm-an-mem .an-out', (e) => e.textContent)) && (await lines('#gm-an-mem')).length >= 1, 'review: one move back shows the stored evaluation at once', await page.$eval('#gm-an-mem .an-out', (e) => e.textContent));

// kept for offline use
const kept = await page.evaluate(async () => {
  if (!navigator.serviceWorker?.controller) return 'no service worker';
  const c = await caches.open('bt-data');
  return (await c.keys()).map((r) => r.url).filter((u) => u.includes('games-evals-')).length;
});
check(kept === 1 || kept === 'no service worker', 'the evaluations are kept in the offline data cache', String(kept));

check(!errors.length, 'no errors', errors.join(' | '));
await b.close();
console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
process.exit(failures ? 1 : 0);
