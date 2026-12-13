// Endgame trainer test: a drill played to mate by clicking moves (native Stockfish picks
// our moves), then a scan of real bullet games and one attempt.
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { relayRemote, lichessUser } from './testlib.mjs';
const sf = spawn('/usr/games/stockfish'); let buf = ''; const waiters = [];
sf.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); for (const w of waiters.slice()) w(l); } });
const best = (fen) => new Promise((res) => { const w = (l) => { if (l.startsWith('bestmove')) { waiters.splice(waiters.indexOf(w), 1); res(l.split(' ')[1]); } }; waiters.push(w); sf.stdin.write(`position fen ${fen}\ngo depth 14\n`); });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage();
await page.evaluateOnNewDocument(() => { try { localStorage.setItem('bt.v1.tab', 'train'); } catch { /* */ } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await relayRemote(page);
await page.setViewport({ width: 1280, height: 900 });
await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
await page.click('[data-tab=endgames]'); await wait(400);
async function clickSq(sq) {
  const box = await page.$eval('#eg-board', (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width }; });
  const white = await page.evaluate(() => window.__bt.eg.color === 'white');
  const f = sq.charCodeAt(0) - 97, r = Number(sq[1]) - 1, s = box.w / 8;
  const x = box.x + (white ? f : 7 - f) * s + s / 2, y = box.y + (white ? 7 - r : r) * s + s / 2;
  await page.mouse.click(x, y);
}
async function playOut(maxMoves) {
  for (let i = 0; i < maxMoves; i++) {
    const st = await page.evaluate(() => { const g = window.__bt.eg; return { done: g.done, fen: g.ch.fen(), thinking: g.thinking, myTurn: (g.ch.turn() === 'w') === (g.color === 'white') }; });
    if (st.done) break;
    if (!st.myTurn || st.thinking) { await wait(150); i--; continue; }
    const mv = await best(st.fen);
    await clickSq(mv.slice(0, 2)); await wait(60); await clickSq(mv.slice(2, 4)); await wait(250);
  }
  return page.$eval('#eg-result', (e) => e.textContent);
}
// drill
await page.click('#eg-drills button[data-drill=KQK]');
await page.waitForFunction(() => window.__bt.eg && window.__bt.eg.ch, { timeout: 60000 });
console.log('drill fen:', await page.evaluate(() => window.__bt.eg.ch.fen()));
await page.screenshot({ path: 'shot-11-drill.png' });
console.log('drill result:', await playOut(40));
await page.screenshot({ path: 'shot-12-drill-done.png' });
// scan real bullet games
await page.type('#eg-user', lichessUser()); await page.select('#eg-max', '100');
const t0 = Date.now();
await page.click('#eg-scan');
await page.waitForFunction(() => /had a winning|none|Couldn/.test(document.getElementById('eg-msg').textContent), { timeout: 600000 });
console.log('scan:', await page.$eval('#eg-msg', (e) => e.textContent), `(${Math.round((Date.now() - t0) / 1000)} s)`);
const rows = await page.$$eval('#eg-list .eg-row', (r) => r.map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
console.log('found:', rows.slice(0, 6));
if (rows.length) {
  await page.click('#eg-list .eg-row'); await wait(800);
  console.log('game info:', await page.$eval('#eg-info', (e) => e.textContent.replace(/\s+/g, ' ').trim()));
  console.log('clock:', await page.$eval('#eg-clock-me', (e) => e.textContent));
  await page.screenshot({ path: 'shot-13-game.png' });
  console.log('game result:', await playOut(60));
}
console.log('endgame attempts saved:', await page.evaluate(() => window.__bt.progress.endgames.length), 'errors:', errors.filter((e) => !/tablebase|403|Failed to load resource/.test(e)));
sf.kill(); await b.close();
