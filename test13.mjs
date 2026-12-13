// Blindfold conversion: study → pieces vanish after the first move → slip alert → continue/peek → give up.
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
const visiblePieces = () => page.$$eval('#eg-board piece', (ps) => ps.filter((p) => getComputedStyle(p).opacity !== '0').length);
console.log('blind box shown:', await page.$eval('#eg-blindbox', (e) => !e.hidden), '| msg:', await page.$eval('#eb-msg', (e) => e.textContent));
console.log('clock settings hidden:', await page.$$eval('.eg-speed-only', (els) => els.every((e) => e.hidden)));

// 1. Lichess puzzle ending: rook endings, up to 7 pieces
await page.select('#eb-type', 'rookEndgame'); await page.select('#eb-pieces', '7'); await wait(200);
console.log('filtered:', await page.$eval('#eb-msg', (e) => e.textContent));
await page.$eval('#eb-info', (e) => { if (!e.checked) e.click(); });   // position info is off by default since December 2026
await page.evaluate(() => { window.__bt.tune('endgames', false); window.__bt.egNew(); }); await wait(500);
console.log('study phase — info:', await page.$eval('#eg-info .status', (e) => e.textContent), '| pieces visible:', await visiblePieces(),
  '| last move squares:', await page.$$eval('#eg-board square.last-move', (s) => s.length));
await page.screenshot({ path: '/home/claude/shots/eb-study.png' });
// first move typed
const san = await page.evaluate(() => window.__bt.eg.ch.moves()[0]);
await page.type('#eg-move', san); await page.keyboard.press('Enter');
await wait(300);
console.log(`after typing ${san}: board blind:`, await page.$eval('#eg-board', (e) => e.classList.contains('blind')), '| pieces visible:', await visiblePieces());
await page.waitForFunction(() => window.__bt.eg.san.length >= 2, { timeout: 15000 });
console.log('after reply: last move squares:', await page.$$eval('#eg-board square.last-move', (s) => s.length),
  '| move dots:', await page.$$eval('#eg-board square.move-dest', (s) => s.length), '| moves list:', await page.$eval('#eg-moves', (e) => e.innerText.replace(/\s+/g, ' ')));
await page.screenshot({ path: '/home/claude/shots/eb-blind.png' });
// typing errors
await page.type('#eg-move', 'Zz9'); await page.keyboard.press('Enter'); await wait(100);
console.log('bad notation note:', await page.$eval('#eg-note', (e) => e.textContent));
await page.$eval('#eg-move', (e) => { e.value = ''; });
// peek
await page.click('#eg-peek'); await wait(150);
console.log('peek: blind class', await page.$eval('#eg-board', (e) => e.classList.contains('blind')), '| button', await page.$eval('#eg-peek', (e) => e.textContent));
await page.click('#eg-peek'); await wait(150);
console.log('unpeek: blind class', await page.$eval('#eg-board', (e) => e.classList.contains('blind')), '| peeks', await page.evaluate(() => window.__bt.eg.peeks));

// 2. Queen vs rook drill, blindfold: hang the queen → "lost" alert
await page.$eval('#eg-drills [data-drill=KQKR]', (e) => e.click());
await page.waitForFunction(() => window.__bt.eg?.pos.drill === 'KQKR' && !window.__bt.eg.done, { timeout: 30000 });
const hang = await page.evaluate(() => {
  const ch = window.__bt.eg.ch;
  for (const m of ch.moves({ verbose: true })) {
    if (m.piece !== 'q') continue;
    const fen = ch.fen();
    ch.move(m);
    const takes = ch.moves({ verbose: true }).some((r) => r.to === m.to);
    ch.load(fen);
    if (takes) return m.san;
  }
  return null;
});
console.log('hanging the queen with', hang);
await page.type('#eg-move', hang); await page.keyboard.press('Enter');
await page.waitForFunction(() => window.__bt.eg.san.length >= 2, { timeout: 15000 });
await wait(200);
console.log('alert:', await page.$eval('#eg-result', (e) => e.textContent));
console.log('buttons: continue', await page.$eval('#eg-continue', (e) => !e.hidden), '| retry', await page.$eval('#eg-retry', (e) => !e.hidden),
  '| slip marked:', await page.$$eval('#eg-moves .m.slip', (s) => s.map((x) => x.textContent)));
await page.screenshot({ path: '/home/claude/shots/eb-alert.png' });
await page.click('#eg-continue'); await wait(100);
console.log('after continue: alert text', JSON.stringify(await page.$eval('#eg-result', (e) => e.textContent)), '| still blind', await page.$eval('#eg-board', (e) => e.classList.contains('blind')));
await page.click('#eg-giveup'); await wait(200);
console.log('gave up:', await page.$eval('#eg-result', (e) => e.textContent), '| board revealed', !(await page.$eval('#eg-board', (e) => e.classList.contains('blind'))));
console.log('saved:', JSON.stringify(await page.evaluate(() => window.__bt.progress.endgames.slice(-1))));
await page.click('#eg-retry'); await wait(300);
console.log('retry → study again, pieces visible:', await visiblePieces());

// 3. phone layout
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.waitForFunction(() => window.__bt && (window.__bt.cur || void window.__bt.puzzles()));
await page.$eval('[data-tab=endgames]', (e) => e.click()); await wait(500);
await page.evaluate(() => { window.__bt.tune('endgames', false); window.__bt.egNew(); }); await wait(600);
const s2 = await page.evaluate(() => window.__bt.eg.ch.moves()[0]);
await page.type('#eg-move', s2); await page.keyboard.press('Enter');
await page.waitForFunction(() => window.__bt.eg.san.length >= 2, { timeout: 15000 });
await page.evaluate(() => window.scrollTo(0, 0));
await page.screenshot({ path: '/home/claude/shots/eb-phone.png', fullPage: false });
console.log('errors:', errors);
await b.close();
