// Miniatures: list + player filter, Browse without notes, Memory tags the game, Memorised list,
// recall, remove. Needs dist/ served on :8765.   node test-mini.mjs
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';

const URL = 'http://localhost:8765/', SHOTS = '/home/claude/shots';
mkdirSync(SHOTS, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage();
await page.evaluateOnNewDocument(() => { try { localStorage.setItem('bt.v1.tab', 'train'); } catch { /* */ } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.setViewport({ width: 1280, height: 900 });
await page.goto(URL, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && window.__bt.cur);
check((await page.title()) === 'visuallychess' && /visuallychess/.test(await page.$eval('.brand', (e) => e.textContent)), 'renamed to visuallychess');

await page.click('[data-tab=games]'); await wait(500);
const games = await page.evaluate(async () => (await (await fetch('games.json')).json()).games);
check(games.length > 20 && games.every((g) => g.players.length && !g.notes && !g.intro), `${games.length} games, all with a famous player, no notes`);
const rows = await page.$$eval('#gm-list .gm-row', (r) => r.length);
check(rows === games.length, 'all games listed', `${rows}`);
check(/Short games by world champions/.test(await page.$eval('#gm-hint', (e) => e.textContent)), 'list hint');
const opts = await page.$$eval('#gm-player option', (o) => o.map((x) => x.textContent));
console.log('  players:', opts.slice(0, 8).join(' | '), '…');
const fischer = opts.find((o) => o.startsWith('Bobby Fischer'));
check(!!fischer, 'Bobby Fischer in the player menu', fischer);
await page.select('#gm-player', 'Bobby Fischer'); await wait(200);
const fRows = await page.$$eval('#gm-list .gm-row b', (r) => r.map((x) => x.textContent));
check(fRows.length === Number(fischer.match(/\((\d+)\)/)[1]) && fRows.every((t) => t.includes('Fischer')), 'player filter', fRows.join(' / '));
await page.screenshot({ path: `${SHOTS}/mini-list.png` });

// open a game: Browse, no note box
await page.click('#gm-list .gm-row'); await wait(400);
check(await page.$('#gm-note') === null, 'no notes box');
check(await page.$eval('#gm-mode button[aria-pressed=true]', (e) => e.textContent) === 'Browse', 'opens in Browse');
const total = await page.evaluate(() => window.__bt.gm.game.moves.length);
for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
await wait(250);
check(await page.$eval('#gm-pos', (e) => e.textContent) === `5 / ${total}`, 'arrow keys step through', await page.$eval('#gm-pos', (e) => e.textContent));
await page.click('#gm-last'); await wait(200);
console.log('  end:', await page.$eval('#gm-pos', (e) => e.textContent), '·', await page.$eval('#gm-sub', (e) => e.textContent));
check(await page.$eval('#gm-tagged', (e) => e.hidden), 'not memorised yet');
await page.screenshot({ path: `${SHOTS}/mini-browse.png` });

// Memory: tags the game, play all moves by dragging (via chessground's API through a click on squares)
await page.click('#gm-mode button[data-v=memory]'); await wait(300);
check(!(await page.$eval('#gm-tagged', (e) => e.hidden)), 'Memory adds it to the memorised games');
const id = await page.evaluate(() => window.__bt.gm.game.id);
check(await page.evaluate((id) => { const s = window.__bt.progress.games[id]; return s.tag > 0; }, id), 'tag stored in progress');
// play the moves: one wrong try on move 1, then all correct
const moveSq = async (from, to) => {
  const box = await (await page.$('#gm-board')).boundingBox(), sq = box.width / 8;
  const xy = (s) => [box.x + ('abcdefgh'.indexOf(s[0]) + 0.5) * sq, box.y + (8 - Number(s[1]) + 0.5) * sq];
  const [x1, y1] = xy(from), [x2, y2] = xy(to);
  await page.mouse.click(x1, y1); await wait(60); await page.mouse.click(x2, y2); await wait(120);
};
await moveSq('a2', 'a3'); await wait(100);
check(/Not the game move \(1\/3\)/.test(await page.$eval('#gm-pfeed', (e) => e.textContent)), 'wrong move counted');
const moves = await page.evaluate(() => window.__bt.gm.game.pos.slice(1).map((p) => [p.from, p.to]));
for (const [f, t] of moves) { await moveSq(f, t); await wait(60); }
await wait(300);
const done = await page.evaluate(() => window.__bt.gm.pr);
check(done.done && done.mistakes === 1 && done.helped === 0, 'game replayed from memory', JSON.stringify({ done: done.done, m: done.mistakes, h: done.helped }));
check(/Finished/.test(await page.$eval('#gm-pstatus', (e) => e.textContent)) && !(await page.$eval('#gm-nextrecall', (e) => e.hidden)), 'finish + next button');
await page.screenshot({ path: `${SHOTS}/mini-memory-done.png` });

// Memorised list
await page.click('#gm-back'); await wait(300);
await page.select('#gm-player', ''); await wait(100);
await page.click('#gm-lists button[data-v=mine]'); await wait(300);
const mine = await page.$$eval('#gm-list .gm-row', (r) => r.map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
check(mine.length === 1 && /practised today/.test(mine[0]), 'Memorised list has the game', mine[0]);
check(/\(1\)/.test(await page.$eval('#gm-mine-n', (e) => e.textContent)), 'count on the tab');
check(await page.$eval('#gm-random', (e) => e.textContent) === 'Recall a random game', 'recall button');
await page.screenshot({ path: `${SHOTS}/mini-mine.png` });
await page.click('#gm-random'); await wait(300);
check(await page.$eval('#gm-mode button[aria-pressed=true]', (e) => e.textContent) === 'Memory' && await page.evaluate(() => window.__bt.gm.pr.ply === 0),
  'recall opens in Memory at the start position');
// remove from memorised
await page.click('#gm-untag'); await wait(200);
await page.click('#gm-back'); await wait(300);
check(await page.$$eval('#gm-list .gm-row', (r) => r.length) === 0 && /No games yet|None/.test(await page.$eval('#gm-list', (e) => e.textContent)), 'removed from Memorised');
// survives reload
await page.click('#gm-lists button[data-v=all]'); await wait(200);
await page.click('#gm-random'); await wait(300);
await page.click('#gm-mode button[data-v=memory]'); await wait(200);
await page.reload({ waitUntil: 'networkidle0' }); await page.waitForFunction(() => window.__bt && window.__bt.cur);
await page.click('[data-tab=games]'); await wait(400);
await page.click('#gm-lists button[data-v=mine]'); await wait(300);
check(await page.$$eval('#gm-list .gm-row', (r) => r.length) === 1, 'memorised list kept after reload');

// phone layout
await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
await page.$eval('#gm-lists button[data-v=all]', (e) => e.click()); await wait(400);
await page.screenshot({ path: `${SHOTS}/mini-phone.png`, fullPage: true });

check(!errors.length, 'no page errors', errors.join(' | '));
await b.close();
console.log(failures ? `${failures} FAILED` : 'all miniature tests passed');
process.exit(failures ? 1 : 0);
