// Endgame result popup: slip → Retry move / Show best move / Continue; stalemate → Retry move reopens the game
// and drops the recorded failure; mate → "converted" popup with the retry noted; Esc closes; difficulty levels.
import puppeteer from 'puppeteer-core';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage();
await page.evaluateOnNewDocument(() => { try { localStorage.setItem('bt.v1.tab', 'train'); } catch { /* */ } });
await page.setViewport({ width: 1280, height: 860 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
await page.click('[data-tab=endgames]'); await wait(300);
await page.evaluate(() => document.querySelector('#eg-mode [data-v=blind]')?.click()); await wait(800);   // (the switch is parked when speed endgames are off)

const pop = () => page.evaluate(() => {
  const p = document.getElementById('eg-pop');
  return { shown: !p.hidden, title: document.getElementById('eg-pop-title').textContent, text: document.getElementById('eg-pop-text').textContent,
    buttons: [...document.querySelectorAll('#eg-pop-actions button')].map((x) => x.textContent) };
});
const type = async (san) => { await page.$eval('#eg-move', (e) => { e.value = ''; }); await page.type('#eg-move', san); await page.keyboard.press('Enter'); };
const ok = (cond, label) => console.log(cond ? 'PASS' : 'FAIL', label);

// 1. difficulty levels
ok(await page.$eval('#eb-level', (e) => e.value) === 'easy', 'new profile starts on Easy');
console.log('  easy:', await page.$eval('#eb-msg', (e) => e.textContent), '| fields', await page.evaluate(() => ['eb-lo', 'eb-hi', 'eb-pieces'].map((i) => document.getElementById(i).value).join(' ') + ' mates ' + document.getElementById('eb-mates').checked));
await page.select('#eb-level', 'medium'); await wait(150);
console.log('  medium:', await page.$eval('#eb-msg', (e) => e.textContent), '| lo/hi/pieces', await page.$eval('#eb-lo', (e) => e.value), await page.$eval('#eb-hi', (e) => e.value), await page.$eval('#eb-pieces', (e) => e.value));
await page.select('#eb-level', 'hard'); await wait(150);
console.log('  hard:', await page.$eval('#eb-msg', (e) => e.textContent));
await page.$eval('#eb-lo', (e) => { e.value = '4'; e.dispatchEvent(new Event('change')); }); await wait(150);
ok(await page.$eval('#eb-level', (e) => e.value) === 'custom', 'editing a filter switches to Custom');
await page.select('#eb-level', 'easy'); await wait(150);

// 2. a slip: hang the queen in a Q vs R drill
const hangQueen = () => page.evaluate(() => {
  const ch = window.__bt.eg.ch;
  for (const m of ch.moves({ verbose: true })) {
    if (m.piece !== 'q') continue;
    const fen = ch.fen(); ch.move(m);
    const takes = ch.moves({ verbose: true }).some((r) => r.to === m.to);
    ch.load(fen);
    if (takes) return m.san;
  }
  return null;
});
await page.click('#eg-drills [data-drill=KQKR]');
await page.waitForFunction(() => window.__bt.eg?.pos.drill === 'KQKR' && !window.__bt.eg.done, { timeout: 30000 });
let h = await hangQueen();
await type(h);
await page.waitForFunction(() => !document.getElementById('eg-pop').hidden, { timeout: 15000 });
let p = await pop();
console.log('  slip popup:', JSON.stringify(p));
ok(p.buttons.join('|') === 'Retry move|Show best move|Continue|Reset position|Next position', 'slip popup offers all five actions');
ok(await page.evaluate(() => document.activeElement?.id) === 'eg-move', 'cursor stays in the move box during the game');
await page.screenshot({ path: '/home/claude/shots/pop-slip.png' });

// Retry move, with Enter on the empty move box (= first button)
await page.keyboard.press('Enter'); await wait(200);
let s = await page.evaluate(() => ({ n: window.__bt.eg.san.length, status: window.__bt.eg.status, blind: document.getElementById('eg-board').classList.contains('blind'), tb: window.__bt.eg.takebacks, note: document.getElementById('eg-note').textContent }));
ok(!(await pop()).shown && s.n === 0 && s.status === 'win' && s.blind && s.tb === 1, `Retry move takes back, stays blind (${JSON.stringify(s)})`);

// Show best move
await type(h);
await page.waitForFunction(() => !document.getElementById('eg-pop').hidden, { timeout: 15000 });
await page.click('#eg-pop-actions [data-act=best]');
await page.waitForFunction(() => document.getElementById('eg-note').textContent.startsWith('Best here'), { timeout: 10000 });
s = await page.evaluate(() => ({ note: document.getElementById('eg-note').textContent, shapes: window.__bt.eg && document.querySelectorAll('#eg-board .cg-shapes > g > g').length, hints: window.__bt.eg.hints, n: window.__bt.eg.san.length }));
ok(s.hints === 1 && s.n === 0 && s.shapes >= 1, `Show best move: arrow + name (${JSON.stringify(s)})`);
await page.screenshot({ path: '/home/claude/shots/pop-best.png' });
// play the suggested move: arrow disappears
const best = s.note.match(/Best here: (\S+)/)[1];
await type(best);
await page.waitForFunction(() => window.__bt.eg.san.length >= 2, { timeout: 15000 }); await wait(200);
ok(await page.evaluate(() => !window.__bt.eg.hint && document.querySelectorAll('#eg-board .cg-shapes > g > g').length === 1), `best-move arrow cleared after playing ${best} (only the opponent's reply arrow left)`);
ok(!(await pop()).shown, 'no popup after the best move (still winning)');

// Continue
h = await hangQueen();
await type(h);
await page.waitForFunction(() => !document.getElementById('eg-pop').hidden, { timeout: 15000 });
await page.click('#eg-pop-actions [data-act=continue]'); await wait(150);
ok(!(await pop()).shown && !(await page.evaluate(() => window.__bt.eg.alert)), 'Continue closes the popup and plays on');

// 3. stalemate → Retry move → mate
const endBefore = await page.evaluate(() => (window.__bt.progress.endgames || []).length);
await page.evaluate(() => window.__bt.egStart({ key: 'test:stalemate', src: 'puzzle', fen: 'k7/3Q4/1K6/8/8/8/8/8 w - - 0 1', color: 'white',
  lastMove: undefined, eval: 99, id: 'test', rating: 1000, typeName: 'Queen ending', pieces: 4 }));
await wait(300);
await type('Qc7'); await wait(400);
p = await pop();
console.log('  stalemate popup:', JSON.stringify(p));
ok(p.shown && p.title === 'Stalemate' && p.buttons.join('|') === 'Retry move|Show best move|Reset position|Next position', 'stalemate popup without Continue');
ok(await page.evaluate(() => document.activeElement?.textContent) === 'Retry move', 'game over: first button has focus');
ok(await page.evaluate(() => (window.__bt.progress.endgames || []).length) === endBefore + 1, 'stalemate recorded');
await page.screenshot({ path: '/home/claude/shots/pop-stalemate.png' });
await page.click('#eg-pop-actions [data-act=takeback]'); await wait(200);
s = await page.evaluate(() => ({ done: window.__bt.eg.done, n: window.__bt.eg.san.length, rec: (window.__bt.progress.endgames || []).length, form: !document.getElementById('eg-move-form').hidden }));
ok(!s.done && s.n === 0 && s.rec === endBefore && s.form, `Retry move after stalemate reopens the game and drops the record (${JSON.stringify(s)})`);
await type('Qb7#'); await wait(400);
p = await pop();
console.log('  win popup:', JSON.stringify(p));
ok(p.shown && p.buttons.join('|') === 'Next position|Reset position' && /1 retried move/.test(p.text), 'win popup with the retry noted');
const rec = await page.evaluate(() => window.__bt.progress.endgames.slice(-1)[0]);
ok(rec.ok && rec.takebacks === 1, `record: ${JSON.stringify(rec)}`);
await page.screenshot({ path: '/home/claude/shots/pop-win.png' });
await page.keyboard.press('Escape'); await wait(100);
ok(!(await pop()).shown, 'Esc closes the popup');
ok(await page.$eval('#eg-retry', (e) => !e.hidden) && await page.$eval('#eg-takeback', (e) => e.hidden), 'side buttons after a win: Reset shown, Retry move hidden');

// Gave up: no Retry move
await page.click('#eg-pop-actions [data-act=reset]').catch(() => {});
await page.evaluate(() => document.getElementById('eg-retry').click()); await wait(300);
await page.click('#eg-giveup'); await wait(200);
p = await pop();
ok(p.title === 'Gave up' && p.buttons.join('|') === 'Reset position|Next position', `give up popup: ${p.buttons.join('|')}`);

// 4. phone: slip popup over the board
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });   // reloads the page
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
await page.$eval('[data-tab=endgames]', (e) => e.click()); await wait(500);
await page.evaluate(() => window.__bt.egStart({ key: 'test:phone', src: 'puzzle', fen: 'k7/3Q4/1K6/8/8/8/8/8 w - - 0 1', color: 'white',
  eval: 99, id: 'test', rating: 1000, typeName: 'Queen ending', pieces: 4 }));
await wait(300);
await type('Qd5'); await page.waitForFunction(() => window.__bt.eg.san.length >= 2, { timeout: 15000 }); await wait(300);
h = await hangQueen(); await type(h);
await page.waitForFunction(() => !document.getElementById('eg-pop').hidden, { timeout: 15000 });
await page.evaluate(() => document.getElementById('eg-col').scrollIntoView({ block: 'start' }));
await wait(200);
await page.screenshot({ path: '/home/claude/shots/pop-phone.png' });
const fits = await page.evaluate(() => { const c = document.getElementById('eg-pop-card').getBoundingClientRect(), w = document.getElementById('eg-pop').getBoundingClientRect(); return c.top >= w.top - 1 && c.bottom <= w.bottom + 1 && c.left >= w.left - 1 && c.right <= w.right + 1; });
ok(fits, 'phone: card fits inside the board');
console.log('errors:', errors);
await b.close();
