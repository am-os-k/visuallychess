// Games vs Maia, four modes (December 2026): round pieces, hidden pieces, legal moves, keyboard.
// Each mode has its own rating; the legal-moves and keyboard modes play without a board.
import puppeteer from 'puppeteer-core';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage();
await page.setViewport({ width: 1280, height: 900 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
let fails = 0;
const check = (ok, what, extra = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${extra ? ' ' + extra : ''}`); if (!ok) fails++; };
await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
await page.click('[data-tab=games]'); await wait(300);
const tap = (sel) => page.$eval(sel, (e) => e.click());
const noBoard = () => page.$eval('#layout', (e) => e.classList.contains('noboard'));
const boardW = () => page.$eval('#pl-board', (e) => e.offsetWidth);
const legal = () => page.$$eval('#pl-legal button', (bs) => bs.map((x) => x.textContent));
const ratings = () => page.evaluate(() => Object.fromEntries(['round', 'blind', 'moves', 'keys'].map((k) => [k, window.__bt.progress.maia?.[k]?.r ?? 1500])));

// settings: the four modes in order; the parked board mode is not shown
const modes = await page.$$eval('#pl-view button', (bs) => bs.filter((x) => x.offsetParent !== null || getComputedStyle(x).display !== 'none').filter((x) => !x.classList.contains('parked')).map((x) => x.dataset.v));
check(modes.join() === 'round,blind,moves,keys', 'four modes in order', modes.join());
await tap('#pl-color [data-v=white]');

async function startGame(view, mode = 'rated') {
  await tap(`#pl-view [data-v=${view}]`); await tap(`#pl-mode [data-v=${mode}]`);
  await page.click('#pl-new');
  await page.waitForFunction(() => window.__bt.pl && !window.__bt.pl.done, { timeout: 120000 });
}
const myTurn = (n) => page.waitForFunction((k) => window.__bt.pl.san.length === k && !window.__bt.pl.thinking, { timeout: 30000 }, n);
async function typeMove() { const s = await page.evaluate(() => window.__bt.pl.ch.moves()[0]); await page.type('#pl-move', s); await page.keyboard.press('Enter'); }

// --- round pieces: the board with discs ---
await page.evaluate(() => { document.querySelector('[data-tune=games]').click(); }); await wait(100);
await tap('#pl-view [data-v=round]'); await wait(100);
check(await page.$eval('#pl-board', (e) => e.classList.contains('round')), 'round: discs before the game');
check(await page.$eval('#pl-view-note', (e) => /stone/.test(e.textContent)), 'round: mode note');
check(!(await page.$eval('#pl-lm-set', (e) => e.hidden)), 'legal-move settings always in the settings (the mode picker is on the main view)');
await page.evaluate(() => document.querySelector('[data-tune-done=games]').click()); await wait(100);
await startGame('round');
check(!(await noBoard()) && (await boardW()) > 100, 'round: board shown');
const bg = await page.$eval('#pl-board piece.white', (e) => getComputedStyle(e).backgroundImage);
check(/svg/.test(bg), 'round: white pieces drawn as stones', bg.slice(0, 40));
check(await page.$eval('#pl-board', (e) => e.classList.contains('round') && !e.classList.contains('blind')), 'round: round class while playing');
check(/round pieces/.test(await page.$eval('#pl-track', (e) => e.textContent)), 'round: named in the top line');
await myTurn(0); await typeMove(); await myTurn(2); await typeMove(); await myTurn(4);
await page.click('#pl-peek'); await wait(100);
check(!(await page.$eval('#pl-board', (e) => e.classList.contains('round'))), 'round: peeking shows the real pieces');
await page.click('#pl-peek'); await wait(100);
check(await page.$eval('#pl-board', (e) => e.classList.contains('round')), 'round: hiding again');
let r0 = await ratings();
await page.click('#pl-resign'); await wait(300);
let r1 = await ratings();
check(r1.round < r0.round && r1.blind === r0.blind, 'round: its own rating', `${r0.round} → ${r1.round}`);
check((await page.evaluate(() => window.__bt.progress.maia.games.at(-1).view)) === 'round', 'round: game stored with its mode');
check(!(await page.$eval('#pl-board', (e) => e.classList.contains('round'))), 'round: real pieces after the game');

// --- legal moves: no board, buttons ---
await startGame('moves');
check(await noBoard(), 'legal moves: no board while playing');
check(!(await page.$eval('#pl-vs', (e) => e.hidden)), 'legal moves: names shown in the panel');
check(await page.$eval('#pl-move-form', (e) => e.hidden), 'legal moves: no move box');
const first = await legal();
check(first.join(' ') === 'a3 a4 b3 b4 c3 c4 d3 d4 e3 e4 f3 f4 g3 g4 h3 h4 Na3 Nc3 Nf3 Nh3', 'legal moves: the 20 first moves, pawns first', first.join(' '));
check(/Your move \(you play White\)/.test(await page.$eval('#pl-status', (e) => e.textContent)), 'legal moves: status before the first move', await page.$eval('#pl-status', (e) => e.textContent));
await page.evaluate(() => [...document.querySelectorAll('#pl-legal button')].find((x) => x.textContent === 'e4').click());
check((await page.evaluate(() => window.__bt.pl.san[0])) === 'e4', 'legal moves: a button plays its move');
await myTurn(2);
const st = await page.$eval('#pl-status', (e) => e.textContent);
check(/^Maia played 1\.\.\. \S+\. Your move\.$/.test(st), 'legal moves: Maia\'s move in the status line', st);
await page.click('#pl-peek'); await wait(200);
check(!(await noBoard()) && (await boardW()) > 100, 'legal moves: "Show board" brings the board');
check((await page.$eval('#pl-peek', (e) => e.textContent)) === 'Hide board', 'legal moves: button says Hide board');
await page.click('#pl-peek'); await wait(200);
check(await noBoard(), 'legal moves: board hidden again');
r0 = await ratings();
await page.evaluate(() => [...document.querySelectorAll('#pl-legal button')][0].click()); await myTurn(4);
await page.click('#pl-resign'); await wait(300);
r1 = await ratings();
check(r1.moves < r0.moves && r1.round === r0.round && r1.blind === r0.blind, 'legal moves: its own rating', `${r0.moves} → ${r1.moves}`);
check(!(await noBoard()) && (await boardW()) > 100, 'legal moves: board back after the game');

// what the buttons show: mate, check, capture (a position loaded into a casual game)
await startGame('moves', 'casual');
await page.evaluate(() => window.__bt.pl.ch.load('r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 4 4'));
const setLm = (mate, chk, take) => page.evaluate((a, b2, c) => {
  for (const [id, v] of [['pl-lm-mate', a], ['pl-lm-check', b2], ['pl-lm-take', c]]) { const el = document.getElementById(id); if (el.checked !== v) el.click(); }
}, mate, chk, take);
const f7 = async () => (await legal()).filter((x) => /f7/.test(x)).join(' ');
await setLm(true, true, true);
check(await f7() === 'Bxf7+ Qxf7#', 'mate shown', await f7());
await setLm(false, true, true);
check(await f7() === 'Bxf7+ Qxf7+', 'default: captures and checks shown, mate as a check', await f7());
await setLm(false, false, false);
check(await f7() === 'Bf7 Qf7', 'nothing shown', await f7());
await setLm(false, true, true);
const castle = (await legal()).filter((x) => x.startsWith('K') || x.startsWith('O')).join(' ');
check(castle === 'Kd1 Ke2 Kf1', 'king moves after the queen', castle);
await page.click('#pl-resign'); await wait(300);

// --- keyboard: no board, typed ---
await startGame('keys');
check(await noBoard(), 'keyboard: no board while playing');
check(!(await page.$eval('#pl-move-form', (e) => e.hidden)) && (await page.$eval('#pl-legal', (e) => e.hidden)), 'keyboard: move box, no buttons');
await myTurn(0); await typeMove(); await myTurn(2); await typeMove(); await myTurn(4);
check(/^Maia played 2\.\.\./.test(await page.$eval('#pl-status', (e) => e.textContent)), 'keyboard: status line');
r0 = await ratings();
await page.click('#pl-resign'); await wait(300);
r1 = await ratings();
check(r1.keys < r0.keys && r1.moves === r0.moves, 'keyboard: its own rating', `${r0.keys} → ${r1.keys}`);
const pgn = await page.evaluate(() => window.__bt.pl.pgn);
check(/blindfold game vs Maia \(keyboard\)/.test(pgn), 'keyboard: mode in the PGN');
check(/keyboard/.test(await page.$eval('#pl-list', (e) => e.textContent)), 'recent games name the mode');

// --- hidden pieces: unchanged ---
await startGame('blind', 'casual');
check(!(await noBoard()) && await page.$eval('#pl-board', (e) => e.classList.contains('blind') && !e.classList.contains('round')), 'hidden pieces: board without pieces');
await page.click('#pl-resign'); await wait(300);

// --- stats: one row and one line per mode played ---
await page.click('[data-tab=stats]'); await wait(300);
const rows = await page.$$eval('#rt-m tr', (trs) => trs.map((t) => t.cells[0].textContent));
check(rows.join() === 'Round pieces,Hidden pieces,Legal moves,Keyboard', 'stats: a row per mode', rows.join());
check(await page.$eval('#rt-m-h', (e) => e.textContent) === 'Mode', 'stats: column says Mode');
const paths = await page.$$eval('#chart-m path', (ps) => ps.length);
check(paths === 3, 'stats: a line per rated mode', String(paths));

// --- phone: the controls below the moves in the modes without a board ---
await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
await page.click('[data-tab=games]'); await wait(300);
await startGame('moves', 'casual');
check(await page.$eval('#pl-play', (e) => e.parentElement.id) === 'pl-play-side', 'phone, no board: controls below the moves');
check((await legal()).length === 20, 'phone: legal-move buttons shown');
await page.screenshot({ path: '/tmp/modes-phone.png' });
await page.click('#pl-resign'); await wait(300);
await startGame('round', 'casual');
check(await page.$eval('#pl-play', (e) => e.parentElement.id) === 'pl-play-under', 'phone, board: controls under the top line as before');
await page.click('#pl-resign'); await wait(300);

check(!errors.length, 'no page errors', errors.join('; '));
console.log(fails ? `${fails} failed` : 'all checks passed');
await b.close();
process.exit(fails ? 1 : 0);
