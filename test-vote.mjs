// With dragging and clicking both off, both work on the board after a puzzle (a first visit starts
// with clicking on, test-firstvisit.mjs checks that; this test switches both off). Thumbs up/down
// beside Next after a puzzle (small row under the board on phones, beside the big Next on a
// computer) and beside "Next position" after an endgame: the vote is saved in progress.votes and
// the next one starts. Votes merge like the other results.
// Needs dist/ served on :8765.   node test-vote.mjs
import puppeteer from 'puppeteer-core';
import { mergeProgress, normaliseProgress, voteOf } from './src/progress-model.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };

// ---------------------------------------------------------------- model ---
const a = normaliseProgress({ votes: [{ u: 'x1', id: 'P1', v: 1, t: 10 }, { u: 'x2', id: 'P2', v: -1, t: 11 }, { id: 'P3', v: 5, t: 12 }] });
const b2 = normaliseProgress({ votes: [{ u: 'y1', id: 'P1', v: -1, t: 20 }, { u: 'x2', id: 'P2', v: -1, t: 11 }] });
check(a.votes.length === 2, 'invalid votes are dropped');
const m = mergeProgress(a, b2), m2 = mergeProgress(b2, a);
check(m.votes.length === 3 && JSON.stringify(m.votes) === JSON.stringify(m2.votes), 'votes merge as a union, in any order');
check(voteOf(m, 'P1') === -1 && voteOf(m, 'P2') === -1 && voteOf(m, 'nope') === 0, 'a puzzle\'s vote is its latest one');
check(mergeProgress(normaliseProgress({ votes: [{ u: 'z', id: 'P', v: 1, t: 5 }] }), normaliseProgress({ clearedAt: 6 })).votes.length === 0, 'a reset clears older votes');

// ------------------------------------------------------------------ app ---
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const errors = [];
async function open(vp, tab = 'train', settings = null) {
  const ctx = await b.createBrowserContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewport(vp);
  await page.evaluateOnNewDocument((t, st) => { try { if (!localStorage.getItem('bt.v1.tab')) localStorage.setItem('bt.v1.tab', t);
    if (st && !localStorage.getItem('bt.v1.settings')) localStorage.setItem('bt.v1.settings', st); } catch { /* */ } }, tab, settings && JSON.stringify(settings));
  await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__bt);
  return page;
}
const vis = (page, sel) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; }).catch(() => false);
async function solve(page) {
  await page.waitForFunction(() => window.__bt.cur && !window.__bt.cur.busy);
  const sol = await page.evaluate(() => window.__bt.cur.p.ss.split(' '));
  for (let i = 0; i < sol.length; i += 2) {
    await page.$eval('#move-in', (e) => { e.value = ''; e.focus(); }); await page.type('#move-in', sol[i]); await page.keyboard.press('Enter'); await wait(450);
  }
  await page.waitForFunction(() => window.__bt.cur.done, { timeout: 5000 });
  await page.evaluate(() => document.activeElement?.blur());
}
const votes = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.progress') || '{}').votes || []);

// phone
const phone = await open({ width: 390, height: 664, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, 'train', { dragMoves: false, clickMoves: false });
await phone.waitForFunction(() => window.__bt.cur);
const fresh = await phone.evaluate(() => ({ s: JSON.parse(localStorage.getItem('bt.v1.settings') || 'null'), drag: document.querySelector('#board').classList.contains('vc-drag') }));
check(!fresh.drag && fresh.s && !fresh.s.dragMoves && !fresh.s.clickMoves, 'both switched off: no dragging class, nothing changed', JSON.stringify(fresh));
check(await phone.$eval('#board cg-board', (e) => getComputedStyle(e).touchAction) !== 'none', 'both off: the page can scroll over the hidden board');
check(!(await vis(phone, '#pz-next-row')) && !(await vis(phone, '#pz-vote')), 'while solving: no thumbs');
await solve(phone);
await phone.evaluate(() => scrollTo(0, 0)); await wait(200);
check(await vis(phone, '#pz-next-row .vote-up') && await vis(phone, '#pz-next-row .vote-down') && await vis(phone, '#pz-next-mini'), 'phone: thumbs beside the small Next');
const r = await phone.$eval('#pz-next-row', (e) => Math.round(e.getBoundingClientRect().bottom));
check(r <= 664, 'phone: thumbs and Next visible without scrolling', `bottom ${r}`);
const reviewOk = await phone.evaluate(() => window.__bt.board.state.draggable.enabled && window.__bt.board.state.selectable.enabled);
check(reviewOk, 'both off: after the puzzle dragging and clicking work on the board');
let id = await phone.evaluate(() => window.__bt.cur.p.id);
await phone.click('#pz-next-row .vote-up'); await wait(700);
let v = await votes(phone);
check(v.length === 1 && v[0].id === id && v[0].v === 1 && typeof v[0].u === 'string', 'thumbs up saved', JSON.stringify(v));
check(await phone.evaluate((x) => window.__bt.cur.p.id !== x && !window.__bt.cur.done, id), 'thumbs up: next puzzle started');
check(!(await vis(phone, '#pz-next-row')), 'thumbs hidden again while solving');
await solve(phone);
id = await phone.evaluate(() => window.__bt.cur.p.id);
await phone.click('#pz-next-row .vote-down'); await wait(700);
v = await votes(phone);
check(v.length === 2 && v[1].id === id && v[1].v === -1, 'thumbs down saved', JSON.stringify(v[1]));
check(await phone.evaluate((x) => window.__bt.cur.p.id !== x, id), 'thumbs down: next puzzle started');
// a reload keeps them
await phone.reload({ waitUntil: 'networkidle0' }); await wait(500);
check((await votes(phone)).length === 2, 'votes kept after a reload');

// desktop
const desk = await open({ width: 1280, height: 860 });
await solve(desk);
check(await vis(desk, '#pz-vote .vote-up') && await vis(desk, '#pz-vote .vote-down') && !(await vis(desk, '#pz-next-row')), 'desktop: thumbs beside the big Next, no small row');
id = await desk.evaluate(() => window.__bt.cur.p.id);
await desk.click('#pz-vote .vote-down'); await wait(700);
v = await votes(desk);
check(v.length === 1 && v[0].id === id && v[0].v === -1, 'desktop: vote saved', JSON.stringify(v));

// Give up shows only after your first move: play one legal move that doesn't end the game, wait for the reply
const egFirstMove = async (pg) => {
  const san = await pg.evaluate(() => { const ch = window.__bt.eg.ch;
    return ch.moves().find((m) => { ch.move(m); const over = ch.isGameOver(); ch.undo(); return !over; }); });
  await pg.$eval('#eg-move', (e, v) => { e.value = v; e.form.requestSubmit(); }, san);
  await pg.waitForFunction(() => window.__bt.eg.moves > 0 && !window.__bt.eg.thinking, { timeout: 20000 });
  if (await pg.evaluate(() => window.__bt.eg.alert)) await pg.$eval('#eg-continue', (e) => e.click());   // the move gave away the win
};
// endgame
await desk.click('[data-tab=endgames]');
await desk.waitForFunction(() => window.__bt.eg && window.__bt.eg.pos, { timeout: 20000 });
await wait(800);
check(!(await vis(desk, '#eg-vote')), 'endgame: no thumbs while playing');
const key = await desk.evaluate(() => window.__bt.eg.pos.key);
await egFirstMove(desk);
await desk.$eval('#eg-giveup', (e) => e.click()); await wait(500);
await desk.evaluate(() => { const p = document.getElementById('eg-pop'); if (p) p.hidden = true; });
check(await vis(desk, '#eg-vote .vote-up') && await vis(desk, '#eg-vote .vote-down'), 'endgame over: thumbs beside Next position');
await desk.click('#eg-vote-up');
await desk.waitForFunction((k) => window.__bt.eg && !window.__bt.eg.done && window.__bt.eg.pos.key !== k, { timeout: 20000 }, key).catch(() => {});
v = await votes(desk);
const last = v[v.length - 1];
check(last && last.id === key && last.v === 1 && /\//.test(last.fen || ''), 'endgame: vote saved with the position key and FEN', JSON.stringify(last));
check(await desk.evaluate((k) => !window.__bt.eg.done && window.__bt.eg.pos.key !== k, key), 'endgame: next position started');
check(!(await vis(desk, '#eg-vote')), 'endgame: thumbs hidden again');

check(!errors.length, 'no page errors', errors.slice(0, 3).join(' | '));
await b.close();
console.log(failures ? `${failures} FAILED` : 'all vote tests passed');
process.exit(failures ? 1 : 0);
