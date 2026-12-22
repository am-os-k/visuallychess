// Memorisation (src/memo.js, src/pgn.js): its tab on wide screens, on top of the More menu elsewhere; the
// folders (Memorisation with the built-in games; making, filling with a Lichess study, renaming and
// deleting your own); a folder's two parts (Memorised games, then Games to learn sorted by length with
// "Add a game" first); Browse; a perfect run From
// memory moves a game up and counts; a run with a mistake doesn't; Stats → Memorised games; adding
// games from PGN (several, one illegal, a duplicate), plain moves with a name, Lichess game and study
// links (answered here from fixtures) and other sites; removing an added game; everything kept after
// a reload and merged like other results. Phone size too. Screenshots go to /tmp/memo-*.png.
// Needs dist/ served on :8765.   node test-memo.mjs
import puppeteer from 'puppeteer-core';
import { splitGames, readGame, lichessSource, sortInput, commonName } from './src/pgn.js';
import { foldersOf } from './src/memo.js';
import { mergeProgress, normaliseProgress, progressSince, counts, compare } from './src/progress-model.js';

const URL = 'http://localhost:8765/';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };

// ----------------------------------------------------------- the reader ---
const one = (t) => readGame(splitGames(t)[0]);
check(one('1.e4 e5 2.Nf3 Nc6 3.Bc4 Nd4 4.Nxe5 Qg5 5.Nxf7 Qxg2 6.Rf1 Qxe4+ 7.Be2 Nf3#').ending === 'mate', 'plain moves, mate found');
check(one('e2e4 e7e5 g1f3').moves.join(' ') === 'e4 e5 Nf3', 'coordinates');
check(one('1.e4 e5 2.Sf3 Sc6 3.Lb5 a6 4.0-0').moves.join(' ') === 'e4 e5 Nf3 Nc6 Bb5 a6 O-O', 'German letters and 0-0');
check(one('1. e4 {c} e5 (1... c5 2. Nf3) 2. Nf3! $1 Nc6 3. Bb5 a6 1-0').moves.length === 6, 'comments, variations, NAGs');
check(/move 2\.Ke3/.test(one('1.e4 e5 2.Ke3').error), 'illegal move named', one('1.e4 e5 2.Ke3').error);
check(/Chess960/.test(readGame(splitGames('[Variant "Chess960"]\n1. e4 e5')[0]).error), 'variants refused');
check(splitGames('[White "a"]\n1. e4 e5 *\n[White "b"]\n1. d4 d5 *').length === 2, 'a database splits into games');
check(lichessSource('https://lichess.org/abcdefgh/black').url.includes('/game/export/abcdefgh'), 'Lichess game link');
check(lichessSource('lichess.org/study/abcdefgh/ijklmnop').url.includes('/api/study/abcdefgh/ijklmnop.pgn'), 'Lichess study chapter link');
check(lichessSource('https://lichess.org/broadcast/x/round-1/abcdefgh').url.includes('/api/broadcast/round/abcdefgh.pgn'), 'Lichess broadcast round link');
check(lichessSource('https://lichess.org/broadcast/fide-world-chess-championship-2026/game-6/b0ACq4LF/q6Dz7E8d').url.includes('/api/study/b0ACq4LF/q6Dz7E8d.pgn'), 'Lichess broadcast game link (his link)');
{
  const l = sortInput('https://lichess.org/study/nk2t0m1n/NnOi2xkd').links[0];
  check(l.what === 'study chapter' && l.whole === 'https://lichess.org/study/nk2t0m1n', "a chapter's link knows its study (his link)", JSON.stringify(l));
  const ch = (n, extra = '') => `[Event "My study: ${n}"]\n${extra}[ChapterName "${n}"]\n\n1. e4 {hi} e5 (1... c5 {no}) 2. Nf3 $1 *\n\n`;
  check(commonName(splitGames(ch('One') + ch('Two'))) === 'My study', 'the study\'s name from its chapters\' events');
  check(commonName(splitGames(ch('One', '[StudyName "My study"]\n'))) === 'My study', 'or from its StudyName tag');
  const g = one(ch('One', '[StudyName "My study"]\n'));
  check(g.moves.join(' ') === 'e4 e5 Nf3' && g.title === 'One' && !g.event, 'main line only, no "study: chapter" event', JSON.stringify(g));
  check(commonName(splitGames('[Event "A"]\n1. e4 *\n[Event "B"]\n1. d4 *')) === '', 'nothing in common: no name');
}
check(/Chess\.com/.test(sortInput('https://www.chess.com/game/live/1').notes[0]), 'Chess.com link: what to do instead');

// ------------------------------------------------------------ the model ---
{
  const a = normaliseProgress({ memo: [{ u: 'm1', t: 10, g: 'x', m: 0, s: 0, n: 5 }], mygames: [{ u: 'y1', t: 9, mv: 'e4 e5' }] });
  const b = normaliseProgress({ memo: [{ u: 'm2', t: 20, g: 'x', m: 1, s: 0, n: 5 }], mygames: [{ u: 'y1', t: 9, mv: 'e4 e5' }, { u: 'y2', t: 21, mv: 'd4' }], del: ['y2'] });
  const m = mergeProgress(a, b);
  check(m.memo.length === 2 && m.mygames.length === 1 && m.mygames[0].u === 'y1', 'runs and added games merge; a removed game stays removed');
  check(counts(m).memo === 2 && compare(a, m).added.memo === 1, 'backups count memorisation runs');
  const f = { u: 'f1', t: 5, f: 'F', n: 'Fischer' }, inF = { u: 'y3', t: 6, mv: 'c4', f: 'F' };
  const has = normaliseProgress({ folders: [f], mygames: [inF, { u: 'y4', t: 7, mv: 'b4' }] });
  const two = mergeProgress(has, normaliseProgress({ folders: [{ u: 'f2', t: 8, f: 'F', n: 'Bobby' }] }));
  check(foldersOf(two).length === 1 && foldersOf(two)[0].name === 'Bobby', 'a renamed folder: the latest name', JSON.stringify(foldersOf(two)));
  const dl = mergeProgress(two, normaliseProgress({ del: ['F'] }));
  check(!dl.folders && dl.mygames.length === 1 && dl.mygames[0].u === 'y4' && compare(two, dl).changed, 'a folder deleted on another device goes with its games, the others stay');
  check(progressSince(m, 15).memo.length === 1, 'sync sends new runs');
}

// ------------------------------------------------------------------ app ---
const PGN_GAME = `[Event "Casual game"]
[Site "https://lichess.org/abcdefgh"]
[Date "2020.01.02"]
[White "Alice"]
[Black "Bob"]
[Result "0-1"]

1. f3 e5 2. g4 Qh4# 0-1
`;
const PGN_STUDY = `[Event "Mates: Scholar"]
[ChapterName "Scholar"]
[Result "*"]

1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# *

[Event "Mates: Intro"]
[ChapterName "Intro"]

*
`;
// a full study: 64 chapters, two without moves, comments and side lines in the others
const PGN_BIG = Array.from({ length: 64 }, (_, i) => `[Event "Sixty games: Game ${i + 1}"]\n[White "W${i + 1}"]\n[Black "B${i + 1}"]\n[Result "1-0"]\n[StudyName "Sixty games"]\n[ChapterName "Game ${i + 1}"]\n\n`
  + (i < 2 ? '{ Welcome } *' : `1. ${['e4', 'd4', 'c4', 'Nf3'][i % 4]} { [%csl Ge4] best } ${['a6', 'b6', 'c6', 'd6', 'e6', 'f6', 'g6', 'h6', 'a5', 'b5', 'c5', 'e5', 'f5', 'g5', 'h5', 'Nc6'][i >> 2]} (1... Nf6 2. ${'a3'} { no }) 2. h3 1-0`)).join('\n\n');
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const errors = [];
const ctx = await b.createBrowserContext();
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error' && !/favicon|ERR_FAILED|status of 404/.test(m.text())) errors.push(m.text()); });
await page.setRequestInterception(true);
const asked = [];
page.on('request', (req) => {
  const u = req.url();
  if (!u.startsWith('https://lichess.org/')) return req.continue();
  asked.push(u);
  const body = u.includes('/game/export/abcdefgh') ? PGN_GAME : u.includes('/api/study/abcdefgh') ? PGN_STUDY : u.includes('/api/study/nk2t0m1n.pgn') ? PGN_BIG : u.includes('/api/study/nk2t0m1n/NnOi2xkd.pgn') ? PGN_BIG.split('\n\n[Event')[2].replace(/^/, '[Event') : null;
  if (!body) return req.respond({ status: 404, body: 'not found', headers: { 'access-control-allow-origin': '*' } });
  return req.respond({ status: 200, body, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/x-chess-pgn' } });
});
await page.evaluateOnNewDocument(() => { try { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('bt.v1.tab', 'train'); sessionStorage.setItem('seeded', '1'); } } catch { /* */ } });
await page.setViewport({ width: 1280, height: 900 });
await page.goto(URL, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
const shown = (sel) => page.$eval(sel, (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length)).catch(() => false);
async function boardMove(from, to) {
  const box = await (await page.$('#gm-board')).boundingBox(), sq = box.width / 8;
  const black = await page.$eval('#gm-board', (e) => e.classList.contains('orientation-black'));
  const xy = (s) => { let f = 'abcdefgh'.indexOf(s[0]), r = 8 - Number(s[1]); if (black) { f = 7 - f; r = 7 - r; } return [box.x + (f + 0.5) * sq, box.y + (r + 0.5) * sq]; };
  const [x1, y1] = xy(from), [x2, y2] = xy(to);
  await page.mouse.click(x1, y1); await wait(40); await page.mouse.click(x2, y2); await wait(120);
}
async function typeMove(san) { await page.$eval('#gm-move', (e) => { e.value = ''; }); await page.type('#gm-move', san); await page.keyboard.press('Enter'); await wait(60); }
const rows = (sel) => page.$$eval(`${sel} .gm-row`, (r) => r.map((x) => x.querySelector('b').textContent));
const memo = () => page.evaluate(() => { const s = window.__bt.memo; return { view: s.view, mode: s.mode, id: s.game?.id, pr: s.pr && { ply: s.pr.ply, done: s.pr.done, m: s.pr.mistakes } }; });

// wide screens: a Memorisation tab, and the drills under Drills; narrower: both under More
const marked = () => page.$$eval('.tabs [aria-selected=true]', (b) => b.map((x) => x.id).join());
const menu = () => page.$$eval('#more-menu [role=menuitem]', (b) => b.filter((x) => x.getClientRects().length).map((x) => x.textContent));
await page.click('#more-btn'); await wait(200);
check(!(await menu()).includes('Memorisation') && (await menu()).length === 5 && (await page.$eval('#more-btn', (e) => e.innerText.trim())) === 'Drills', 'wide: the Drills menu has the drills only', (await menu()).join(' | '));
await page.click('#memo-btn'); await wait(500);
check(await page.evaluate(() => window.__bt.tab) === 'memo' && await marked() === 'memo-btn', 'the Memorisation tab opens its page and is marked', await marked());
await page.setViewport({ width: 999, height: 900 }); await wait(200);
check(!(await shown('#memo-btn')) && await marked() === 'more-btn' && (await page.$eval('#more-btn', (e) => e.innerText.trim())) === 'More', 'narrower: no tab of its own, More is marked', await marked());
await page.click('#more-btn'); await wait(200);
check((await menu())[0] === 'Memorisation' && (await menu()).length === 6, 'More menu: Memorisation, then the drills', (await menu()).join(' | '));
await page.click('#more-menu [data-go=memo]'); await wait(200);
await page.setViewport({ width: 1280, height: 900 }); await wait(200);
check(await marked() === 'memo-btn', 'wide again: marked itself');

// the folders: Memorisation, with the built-in games
const folders = () => page.$$eval('#mm-folders .gm-row', (r) => r.map((x) => `${x.querySelector('b').textContent}: ${x.querySelector('.small').textContent}`));
const openFolder = async (id = 'main') => { await page.click(`#mm-folders [data-folder="${id}"]`); await wait(300); };
check((await folders()).length === 2 && (await folders())[0] === 'Memorisation: 23 games to learn · 0 memorised' && (await folders())[1].startsWith('+ New folder'), 'the folder Memorisation, then New folder', (await folders()).join(' | '));
await page.screenshot({ path: '/tmp/memo-0-folders.png' });
await openFolder();
check(await page.$eval('#layout', (e) => e.classList.contains('noboard')) && !(await shown('#gm-board')), 'list without a board');
check(await shown('#mm-mine-box') && await page.$eval('#mm-mine-n', (e) => e.textContent) === '0' && !(await rows('#mm-mine')).length && !(await shown('#mm-own')), 'Memorised games is there, empty; this folder cannot be renamed or deleted');
const learn = await rows('#mm-learn');
check(!(await shown('#mm-order')), 'the Memorisation folder has no order to pick');
check(learn[0] === '+ Add a game' && learn.length === 24, 'Games to learn: Add a game first, then the 23 games', learn.length);
const lens = await page.evaluate(async () => (await (await fetch('games.json')).json()).games.map((g) => g.moves.length));
check(lens.every((n, i) => !i || lens[i - 1] <= n), 'sorted by length', lens.join(','));
check(learn[1].includes('Légal') && /Petrov|Marache/.test(learn[23]), 'shortest first (Légal), longest last (a 20-move mate)', `${learn[1]} … ${learn[23]}`);
await page.screenshot({ path: '/tmp/memo-1-list.png' });

// Browse a game
await page.click('#mm-learn .gm-row[data-id="r-ti-tartakower-1910"]'); await wait(500);
check((await memo()).view === 'game' && await shown('#gm-board') && !(await page.$eval('#layout', (e) => e.classList.contains('noboard'))), 'a game opens with its board');
check(await page.$eval('#gm-mode button[aria-pressed=true]', (e) => e.textContent) === 'Browse', 'opens in Browse');
check(!(await page.$('#gm-about')) && !/Step through|Queen sacrifice/.test(await page.$eval('#gm-play', (e) => e.textContent)), 'no story and no explanation under the moves (his wish)');
for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
await wait(250);
check((await page.$eval('#gm-pos', (e) => e.textContent)).startsWith('4 / 21'), 'arrow keys step through', await page.$eval('#gm-pos', (e) => e.textContent));
check(await page.$eval('#gm-stat', (e) => e.textContent) === '' && !(await shown('#gm-stat')), 'no status line before the first run');
await page.screenshot({ path: '/tmp/memo-2-browse.png' });

// From memory (typing, the default) with one wrong move: not perfect
await page.click('#gm-mode button[data-v=memory]'); await wait(300);
const moves = await page.evaluate(() => window.__bt.memo.game.pos.slice(1).map((p) => [p.from, p.to]));
const sans = await page.evaluate(() => window.__bt.memo.game.moves);
check(await shown('#gm-move'), 'a box to type the moves');
await typeMove('Ke2');
check((await memo()).pr.m === 0 && /isn't legal/.test(await page.$eval('#gm-note', (e) => e.textContent)), 'an illegal typed move is only a note');
await typeMove('a3');
check((await memo()).pr.m === 1 && /Not the game move/.test(await page.$eval('#gm-pfeed', (e) => e.textContent)), 'a wrong move is a mistake');
for (const m of sans) await typeMove(m);
await wait(400);
check((await memo()).pr.done && /1 mistake/.test(await page.$eval('#gm-pfeed', (e) => e.textContent)), 'run finished with 1 mistake', await page.$eval('#gm-pfeed', (e) => e.textContent));
check(/Best run so far: 1 mistake/.test(await page.$eval('#gm-stat', (e) => e.textContent)), 'still not memorised');
check(!(await shown('#gm-move')), 'no move box after the run');
// a perfect run, played on the board (click moves on)
await page.$eval('#set-click', (e) => { e.checked = true; e.dispatchEvent(new Event('change')); });
await page.click('#gm-restart'); await wait(300);
for (const [f, t] of moves) await boardMove(f, t);
await wait(400);
check(/Perfect: the whole game from memory/.test(await page.$eval('#gm-pfeed', (e) => e.textContent)), 'perfect run', await page.$eval('#gm-pfeed', (e) => e.textContent));
check(/Memorised: 1 perfect run/.test(await page.$eval('#gm-stat', (e) => e.textContent)), 'now memorised');
await page.screenshot({ path: '/tmp/memo-3-perfect.png' });
await page.click('#gm-tolist'); await wait(400);
check(await shown('#mm-mine-box') && (await rows('#mm-mine')).length === 1 && (await rows('#mm-mine'))[0].includes('Réti'), 'Réti moved up to Memorised');
check(/1 perfect run/.test(await page.$eval('#mm-mine .gm-row', (e) => e.textContent)) && (await rows('#mm-learn')).length === 23, 'with its count, out of Games to learn');
// a second perfect run from the Memorised list (opens straight in From memory)
await page.click('#mm-mine .gm-row'); await wait(400);
check((await memo()).mode === 'memory', 'a memorised game opens in From memory');
for (const m of sans) await typeMove(m);
await wait(400);
check(/Perfect again: 2 perfect runs/.test(await page.$eval('#gm-pfeed', (e) => e.textContent)), 'second perfect run counted');
await page.click('#gm-back'); await wait(300);
check(/2 perfect runs/.test(await page.$eval('#mm-mine .gm-row', (e) => e.textContent)), 'list shows 2 perfect runs');

// Black wins: the board is seen from Black's side
await page.click('#mm-learn .gm-row[data-id="rodzynski-alekhine-1913"]'); await wait(400);
check(await page.$eval('#gm-board', (e) => e.classList.contains('orientation-black')), "a game Black won is seen from Black's side");
await page.click('#gm-back'); await wait(300);

// Stats
await page.click('[data-tab=stats]'); await wait(600);
check(await shown('#st-memo') && /Réti.*21.*2|Réti/.test(await page.$eval('#mm-stats', (e) => e.textContent)), 'Stats: Memorised games box', await page.$eval('#mm-stats', (e) => e.textContent));
check(await page.$eval('#mm-stats', (e) => e.querySelector('td:last-child').textContent) === '2', 'Stats: perfect runs per game');
check(/1 game from memory|3 games from memory/.test(await page.$eval('#st-sum-list', (e) => e.textContent)), 'Overview: games from memory today', await page.$eval('#st-sum-list dd', (e) => e.textContent));

// Add games
await page.evaluate(() => window.__bt.showTab('memo')); await wait(400);
await page.click('#mm-addbtn'); await wait(300);
check(await shown('#mm-add') && !(await shown('#mm-listbox')), 'Add a game opens its own view');
const paste = async (text) => { await page.$eval('#mm-in', (e, t) => { e.value = t; e.dispatchEvent(new Event('input')); }, text); await wait(800); };
await paste(`[White "Fool"]\n[Black "Mate"]\n[Result "0-1"]\n1. f3 e5 2. g4 Qh4# 0-1\n\n[White "Bad"]\n[Black "Game"]\n1. e4 e5 2. Ke3 *\n\n1.e4 c6 2.d4 d5 3.Nc3 dxe4 4.Nxe4 Nf6 5.Qd3 e5 6.dxe5 Qa5+ 7.Bd2 Qxe5 8.O-O-O Nxe4 9.Qd8+ Kxd8 10.Bg5+ Kc7 11.Bd8#`);
let picks = await page.$$eval('.mm-pick', (ls) => ls.map((l) => ({ t: l.textContent, on: l.querySelector('input').checked, off: l.querySelector('input').disabled })));
check(picks.length === 3 && picks[0].on && picks[1].off && /not legal/.test(picks[1].t) && picks[2].off && /already in this folder/.test(picks[2].t), 'three games found: one to add, one illegal, one already there', JSON.stringify(picks.map((p) => p.t.slice(0, 50))));
await page.screenshot({ path: '/tmp/memo-4-found.png' });
await page.click('#mm-addgo'); await wait(400);
check(await shown('#mm-listbox') && /Added 1 game/.test(await page.$eval('#mm-flash', (e) => e.textContent)), 'added, back on the list');
check((await rows('#mm-learn'))[1] === 'Fool – Mate' && /added/.test(await page.$eval('#mm-learn .gm-row:nth-child(2)', (e) => e.textContent)), 'the shortest game comes first, marked added');
// plain moves with a name
await page.click('#mm-addbtn'); await wait(200);
await paste('1.e4 e5 2.Qh5 Nc6 3.Bc4 Nf6 4.Qxf7#');
check(await shown('#mm-name'), 'no player names: a Name field');
await page.type('#mm-name', 'Scholar test');
await page.click('#mm-addgo'); await wait(400);
check((await rows('#mm-learn')).includes('Scholar test'), 'added with its name');
// Lichess game link
await page.click('#mm-addbtn'); await wait(200);
await paste('https://lichess.org/abcdefgh');
await page.waitForFunction(() => document.querySelector('#mm-addgo'), { timeout: 5000 }).catch(() => {});
check(asked.some((u) => u.includes('/game/export/abcdefgh')) && /Alice – Bob/.test(await page.$eval('#mm-found', (e) => e.textContent)), 'Lichess game link read', asked.join(' '));
await page.click('#mm-addgo'); await wait(300);
check(/already in this folder/.test(await page.$eval('#mm-found', (e) => e.textContent)), "a game with the same moves isn't added twice");
// Lichess study: chapters with moves, empty ones explained
await paste('https://lichess.org/study/abcdefgh');
const st = await page.$eval('#mm-found', (e) => e.textContent);
check(/Found 2 games/.test(st) && /Scholar/.test(st) && /no moves/.test(st), 'Lichess study: its chapters', st.slice(0, 160));
// a Lichess link that isn't there, and Chess.com
await paste('https://lichess.org/zzzzzzzz');
check(/Is it public/.test(await page.$eval('#mm-found', (e) => e.textContent)), 'missing Lichess game explained');
await paste('https://www.chess.com/game/live/123456');
check(/Share, then PGN/.test(await page.$eval('#mm-found', (e) => e.textContent)), 'Chess.com: copy the PGN instead');
await paste('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
check(/position \(FEN\)/.test(await page.$eval('#mm-found', (e) => e.textContent)), 'a FEN alone is explained');
// a big database: nothing ticked, search, select all
const many = Array.from({ length: 80 }, (_, i) => `[White "P${i}"]\n[Black "Q${i}"]\n[Date "19${String(i).padStart(2, '0')}.01.01"]\n1. e4 e5 2. Nf3 ${i % 2 ? 'Nc6' : 'd6'} 3. ${['Bb5', 'Bc4', 'd4', 'Nc3'][i % 4]} * `).join('\n');
await paste(many);
check(/Found 80 games/.test(await page.$eval('#mm-found', (e) => e.textContent)) && await shown('#mm-q') && await page.$eval('#mm-addgo', (e) => e.disabled), '80 games: none ticked, a search box');
await page.type('#mm-q', 'P7'); await wait(300);
check(await page.$$eval('.mm-pick', (l) => l.length) === 11, 'search narrows the list', String(await page.$$eval('.mm-pick', (l) => l.length)));
await page.click('#mm-all'); await wait(200);
check(/Add 11 games|Add \d+ games/.test(await page.$eval('#mm-addgo', (e) => e.textContent)), 'Select all ticks the ones found', await page.$eval('#mm-addgo', (e) => e.textContent));
await page.click('#mm-add-back'); await wait(300);
await page.screenshot({ path: '/tmp/memo-5-list.png', fullPage: true });

// a new folder from a chapter's link: the whole study
await page.click('#mm-tofolders'); await wait(300);
await page.click('#mm-newbtn'); await wait(200);
check(await shown('#mm-newname') && await shown('#mm-create') && !(await shown('#mm-addgo')), 'New folder: a name, the box to paste in, Create folder');
await page.click('#mm-create'); await wait(200);
check(/a name first/.test(await page.$eval('#mm-found', (e) => e.textContent)), 'no folder without a name');
await page.$eval('#mm-in', (e) => { e.value = 'https://lichess.org/study/nk2t0m1n/NnOi2xkd'; e.dispatchEvent(new Event('input')); });
check(await page.$eval('#mm-create', (e) => e.disabled), 'Create folder waits for what was pasted');
await page.waitForFunction(() => /with 62 games/.test(document.querySelector('#mm-create').textContent), { timeout: 15000 }).catch(() => {});
check(asked.some((u) => u.includes('/api/study/nk2t0m1n.pgn') && /comments=false/.test(u) && /variations=false/.test(u)) && !asked.some((u) => u.includes('NnOi2xkd')), 'the whole study is asked for, without comments and side lines');
check(await page.$eval('#mm-create', (e) => e.textContent) === 'Create folder with 62 games' && await page.$eval('#mm-newname', (e) => e.value) === 'Sixty games', '62 games ticked (2 chapters have no moves), the name filled in', await page.$eval('#mm-create', (e) => e.textContent));
await page.screenshot({ path: '/tmp/memo-8-newfolder.png' });
await page.click('#mm-create'); await wait(500);
check(await page.$eval('#mm-fname', (e) => e.textContent) === 'Sixty games' && (await rows('#mm-learn')).length === 63 && !(await rows('#mm-mine')).length && /Added 62 games/.test(await page.$eval('#mm-flash', (e) => e.textContent)), 'the folder opens: 62 games to learn, none memorised');
check(await page.evaluate(() => window.__bt.progress.mygames.filter((x) => x.f).every((x) => x.mv.split(' ').length === 3 && !x.ev)), 'main lines only');
await page.screenshot({ path: '/tmp/memo-9-folder.png' });
// your own folder: in the order of the study, or by length if you pick that
check((await rows('#mm-learn')).slice(1).every((x, i) => x === `W${i + 3} – B${i + 3}`), "in the study's order", (await rows('#mm-learn')).slice(1, 4).join(' | '));
// a game memorised there stays in that folder
await page.click('#mm-learn .gm-row[data-id]'); await wait(300);
check(/^W\d+ – B\d+$/.test(await page.$eval('#gm-title', (e) => e.textContent)) && /Game \d+/.test(await page.$eval('#gm-sub', (e) => e.textContent)), "a game with its players and its chapter's name", await page.$eval('#gm-sub', (e) => e.textContent));
await page.click('#gm-mode button[data-v=memory]'); await wait(200);
for (const m of await page.evaluate(() => window.__bt.memo.game.moves)) await typeMove(m);
await wait(300); await page.click('#gm-tolist'); await wait(300);
check((await rows('#mm-mine')).length === 1 && (await rows('#mm-learn')).length === 62 && await page.$eval('#mm-mine-n', (e) => e.textContent) === '1', 'memorised: it moved within its folder');
// Add games there: the same chapter again, then the whole study from it
await page.click('#mm-addbtn'); await wait(200);
await paste('https://lichess.org/study/nk2t0m1n/NnOi2xkd');
check(await shown('#mm-whole') && /already in this folder/.test(await page.$eval('#mm-found', (e) => e.textContent)), 'adding to a folder: the one chapter, with "Get the whole study"', await page.$eval('#mm-found', (e) => e.textContent.slice(0, 120)));
await page.click('#mm-whole'); await wait(1500);
check(/Found 64 games/.test(await page.$eval('#mm-found', (e) => e.textContent)) && await page.$eval('#mm-addgo', (e) => e.disabled), 'the whole study: all there already');
// a built-in game may be in your folder too
await paste('1.e4 c6 2.d4 d5 3.Nc3 dxe4 4.Nxe4 Nf6 5.Qd3 e5 6.dxe5 Qa5+ 7.Bd2 Qxe5 8.O-O-O Nxe4 9.Qd8+ Kxd8 10.Bg5+ Kc7 11.Bd8#');
await page.click('#mm-addgo'); await wait(300);
check((await rows('#mm-learn')).length === 63, 'a game of another folder can be added here as well');
await page.click('#mm-addbtn'); await wait(200); await paste('1. g4 *'); await page.click('#mm-addgo'); await wait(300);
const last = async () => (await rows('#mm-learn')).at(-1);
check(await last() === 'Game of 1 move' && await shown('#mm-order'), 'a game added later comes last', await last());
await page.click('#mm-order [data-v=length]'); await wait(200);
check((await rows('#mm-learn'))[1] === 'Game of 1 move' && /move/.test(await page.$eval('#mm-learn .gm-row:last-child', (e) => e.textContent)) && !/^W/.test(await last()), 'By length: shortest first, longest last', await last());
await page.click('#mm-tofolders'); await wait(200); await page.click('#mm-folders .gm-row:nth-child(2)'); await wait(300);
check((await rows('#mm-learn'))[1] === 'Game of 1 move' && await page.$eval('#mm-order [data-v=length]', (e) => e.getAttribute('aria-pressed')) === 'true', 'the choice is kept');
await page.click('#mm-order [data-v=added]'); await wait(200);
check(await last() === 'Game of 1 move', 'As added again');
await page.click('#mm-learn .gm-row:last-child'); await wait(300);
await page.click('#gm-remove'); await wait(100); await page.click('#gm-remove'); await wait(300);
check((await rows('#mm-learn')).length === 63, 'and removed again');
await page.click('#mm-tofolders'); await wait(300);
check((await folders())[1] === 'Sixty games: 62 games to learn · 1 memorised' && (await folders())[0].endsWith('· 1 memorised'), 'the folders show their counts', (await folders()).join(' | '));
// an empty folder: rename it, delete it
await page.click('#mm-newbtn'); await wait(200);
await page.type('#mm-newname', 'My <b>openings</b>'); await page.keyboard.press('Enter'); await wait(300);
check(await page.$eval('#mm-fname', (e) => e.textContent) === 'My <b>openings</b>' && /No games in this folder yet/.test(await page.$eval('#mm-learn', (e) => e.textContent)), 'an empty folder');
await page.click('#mm-rename'); await wait(100);
await page.$eval('#mm-rename-in', (e) => { e.value = ''; }); await page.type('#mm-rename-in', 'Traps'); await page.keyboard.press('Enter'); await wait(300);
check(await page.$eval('#mm-fname', (e) => e.textContent) === 'Traps', 'renamed');
await page.click('#mm-delete'); await wait(100); await page.click('#mm-delete'); await wait(300);
const deletedAt = Date.now();
check((await folders()).length === 3 && !(await folders()).some((x) => x.startsWith('Traps')), 'deleted', (await folders()).join(' | '));
// the limit: 1,000 games in all folders together
await page.evaluate(() => { const p = window.__bt.progress; window.__keep = p.mygames; p.mygames = p.mygames.concat(Array.from({ length: 995 - p.mygames.length }, (_, i) => ({ u: `x${i}`, t: 1, mv: 'e4' }))); });
await page.click('#mm-newbtn'); await wait(200);
await paste('https://lichess.org/study/nk2t0m1n'); await wait(700);
check(/1,000 games of your own/.test(await page.$eval('#mm-room', (e) => e.textContent)) && /first 5/.test(await page.$eval('#mm-room', (e) => e.textContent)), 'too many: it says how many fit', await page.$eval('#mm-room', (e) => e.textContent));
await page.evaluate(() => { window.__bt.progress.mygames = window.__keep; });
await page.click('#mm-add-back'); await wait(300);
await page.click('[data-tab=stats]'); await wait(500);
check(/Sixty games/.test(await page.$eval('#mm-stats', (e) => e.textContent)), "Stats: a game of your folder with the folder's name", await page.$eval('#mm-stats', (e) => e.textContent));
await page.evaluate(() => window.__bt.showTab('memo')); await wait(300);
await openFolder();

// remove an added game
await page.click('#mm-learn .gm-row:nth-child(2)'); await wait(400);
check(await shown('#gm-own'), 'an added game can be removed');
const u = await page.evaluate(() => window.__bt.memo.game.u);
// a second tap counts also when the deleted folder's 4 seconds end between the two taps
await wait(Math.max(0, deletedAt + 3500 - Date.now()));
await page.click('#gm-remove'); await wait(900); await page.click('#gm-remove'); await wait(400);
check(!(await rows('#mm-learn')).includes('Fool – Mate') && await page.evaluate((u) => window.__bt.progress.del.includes(u), u), 'removed (and remembered as removed)');

// after a reload
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
await page.evaluate(() => window.__bt.showTab('memo')); await wait(600);
check((await folders())[1]?.startsWith('Sixty games: 62'), 'the folder is still there after a reload', (await folders()).join(' | '));
await openFolder();
check((await rows('#mm-mine')).length === 1 && (await rows('#mm-learn')).includes('Scholar test') && !(await rows('#mm-learn')).includes('Fool – Mate'), 'kept after a reload (the removed game stays away)', JSON.stringify([await rows('#mm-mine'), await rows('#mm-learn'), await page.evaluate(() => [window.__bt.tab, window.__bt.memo.view])]));

// Games tab: Play Maia only
await page.click('[data-tab=games]'); await wait(500);
check(!(await page.$('#gm-section')) && await shown('#pl-box') && await shown('#pl-board') && !(await shown('#gm-board')), 'Games tab: Play Maia only');

// delete the folder with its games
await page.evaluate(() => window.__bt.showTab('memo')); await wait(300);
await page.click('#mm-tofolders'); await wait(300);
await page.click('#mm-folders .gm-row:nth-child(2)'); await wait(300);
const before = await page.evaluate(() => window.__bt.progress.mygames.length);
await page.click('#mm-delete'); await wait(100);
check(/with its 63 games/.test(await page.$eval('#mm-delete', (e) => e.textContent)), 'deleting asks once more', await page.$eval('#mm-delete', (e) => e.textContent));
await page.click('#mm-delete'); await wait(400);
const p1 = await page.evaluate(() => ({ n: window.__bt.progress.mygames.length, f: window.__bt.progress.folders, stored: JSON.parse(localStorage.getItem('bt.v1.progress')).mygames.length }));
check(before - p1.n === 63 && p1.stored === p1.n && !p1.f && (await folders()).length === 2, 'the folder and its 63 games are gone, the others stay', JSON.stringify(p1));

// phone
await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
await page.evaluate(() => window.__bt.showTab('memo')); await wait(500);
await page.screenshot({ path: '/tmp/memo-6-phone-folders.png' });
await openFolder();
await page.screenshot({ path: '/tmp/memo-6-phone-list.png' });
await page.click('#mm-learn .gm-row[data-id="greco-nn-1620"]'); await wait(500);
check(await shown('#gm-board') && await shown('#gm-mode'), 'phone: board and controls');
const w = await page.evaluate(() => document.documentElement.scrollWidth);
check(w <= 390, 'phone: no sideways scroll', String(w));
await page.screenshot({ path: '/tmp/memo-7-phone-game.png' });

// in the claude.ai preview (a frame that can't reach other sites): a Lichess link says so
{
  const pv = await ctx.newPage();
  pv.on('pageerror', (e) => errors.push(`preview: ${e}`));
  await pv.setRequestInterception(true);
  pv.on('request', (req) => (req.url().startsWith('https://lichess.org/') ? req.abort('blockedbyclient') : req.continue()));
  await pv.setViewport({ width: 1280, height: 900 });
  await pv.setContent(`<iframe src="${URL}" style="width:1200px;height:880px;border:0"></iframe>`, { waitUntil: 'networkidle0' });
  const f = pv.frames().find((x) => x.url().startsWith(URL));
  await f.waitForFunction(() => window.__bt && window.__bt.tab);
  await f.evaluate(() => window.__bt.showTab('memo')); await wait(600);
  await f.click('#mm-folders [data-folder=main]'); await wait(300);
  await f.click('#mm-addbtn'); await wait(200);
  await f.$eval('#mm-in', (e) => { e.value = 'https://lichess.org/broadcast/fide-world-chess-championship-2026/game-6/b0ACq4LF/q6Dz7E8d'; e.dispatchEvent(new Event('input')); });
  await wait(1200);
  const t = await f.$eval('#mm-found', (e) => e.textContent);
  check(/work on the website itself, not in this preview/.test(t) && !/Are you online/.test(t), 'preview: Lichess links explained, not "are you online?"', t.slice(0, 140));
  await pv.close();
}

check(!errors.length, 'no errors on the page', errors.join(' | '));
await b.close();
console.log(failures ? `\n${failures} FAILED` : '\nALL PASS');
process.exit(failures ? 1 : 0);
