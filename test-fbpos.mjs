// Puzzle modes on a phone: the message line ("✗ … isn't the move. Try again.", "✓ Best move!", typing
// hints) sits between the moves and the move box, so it is in view while you use the keypad, and the
// move box and keypad don't move when a message appears (December 2026). Tactics/Blind tactics/Opening
// share #feedback; Blind storm/streak have #rn-fb. Screenshots go to /tmp/fbpos-*.png.
// Needs dist/ served on :8765.   node test-fbpos.mjs
import puppeteer from 'puppeteer-core';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const errors = [];

async function open(vp, tab) {
  const ctx = await b.createBrowserContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewport(vp);
  await page.evaluateOnNewDocument((t) => {
    try {
      localStorage.setItem('bt.v1.tab', t);
      const s = JSON.parse(localStorage.getItem('bt.v1.settings') || '{}');
      s.keypad = true;
      localStorage.setItem('bt.v1.settings', JSON.stringify(s));
    } catch { /* */ }
  }, tab);
  await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__bt && window.__bt.runs && (window.__bt.cur || void window.__bt.puzzles()), { timeout: 60e3 });
  return page;
}
const rect = (page, id) => page.$eval('#' + id, (e) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: r.height }; });
// scroll so the keypad's bottom is the screen's bottom (how you hold it while typing on a phone)
const keypadAtBottom = (page, kid) => page.$eval('#' + kid, (e) => { const r = e.getBoundingClientRect(); window.scrollBy(0, r.bottom - window.innerHeight + 8); });
const inView = (page, id) => page.$eval('#' + id, (e) => { const r = e.getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= window.innerHeight; });
const order = (page, a, c) => page.evaluate((x, y) => !!(document.getElementById(x).compareDocumentPosition(document.getElementById(y)) & Node.DOCUMENT_POSITION_FOLLOWING), a, c);

for (const vp of [{ width: 390, height: 844 }, { width: 360, height: 740 }]) {
  const tag = `${vp.width}px`;
  // ---- Blind tactics (same line as Visualisation tactics and Opening) ----
  const page = await open({ ...vp, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, 'blind');
  await page.waitForFunction(() => window.__bt.cur?.mode === 'blind' && window.__bt.cur.shown, { timeout: 20e3 });
  check(await order(page, 'moves', 'feedback') && await order(page, 'feedback', 'move-form'), `${tag} tactics: message line between the moves and the move box`);
  await keypadAtBottom(page, 'keypad');
  const in0 = await rect(page, 'move-in'), kp0 = await rect(page, 'keypad');
  // a legal move that isn't the solution
  const wrong = await page.evaluate(() => {
    const c = window.__bt.cur, want = c.p.solution[c.step];
    return c.ch.moves().find((m) => m !== want && m.replace(/[+#]/g, '') !== want.replace(/[+#]/g, ''));
  });
  await page.$eval('#move-in', (e) => { e.value = ''; });
  for (const k of wrong.replace(/[+#]/g, '').match(/O-O-O|O-O|./g)) await page.tap(`#keypad [data-k="${k}"]`);
  await page.tap('#keypad [data-k="go"]');
  await wait(150);
  const fb = await page.$eval('#feedback', (e) => ({ t: e.textContent, cls: e.className }));
  check(/isn't the move/.test(fb.t) && /bad/.test(fb.cls), `${tag} tactics: wrong move message`, fb.t);
  const f1 = await rect(page, 'feedback'), in1 = await rect(page, 'move-in'), kp1 = await rect(page, 'keypad');
  check(f1.bottom <= in1.top, `${tag} tactics: the message is above the move box`);
  check(await inView(page, 'feedback'), `${tag} tactics: the message is in view with the keypad at the screen's bottom`);
  check(Math.abs(in1.top - in0.top) < 1 && Math.abs(kp1.top - kp0.top) < 1, `${tag} tactics: move box and keypad didn't move`, `${in0.top} → ${in1.top}`);
  await page.screenshot({ path: `/tmp/fbpos-tactics-${vp.width}.png` });
  // typing hints show in the same place, on one line
  await page.$eval('#move-in', (e) => { e.value = 'zz'; });
  await page.tap('#keypad [data-k="go"]');
  await wait(100);
  const f2 = await rect(page, 'feedback'), in2 = await rect(page, 'move-in');
  check(/notation/.test(await page.$eval('#feedback', (e) => e.textContent)) && f2.h <= f1.h + 1 && Math.abs(in2.top - in0.top) < 1,
    `${tag} tactics: typing hint on one line, move box still in place`, `height ${f2.h}`);
  await page.close();

  // ---- Blind streak (Blind storm uses the same box) ----
  const pg = await open({ ...vp, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, 'home');
  await pg.tap('#blind-btn'); await wait(80);
  await pg.tap('#blind-menu [data-go="streak"]');
  await pg.waitForFunction(() => window.__bt.runs.state.puzzle?.ready, { timeout: 20e3 });
  check(await order(pg, 'rn-moves', 'rn-fb') && await order(pg, 'rn-fb', 'rn-form'), `${tag} streak: message line between the moves and the move box`);
  await keypadAtBottom(pg, 'rn-keypad');
  const r0 = await rect(pg, 'rn-move');
  await pg.$eval('#rn-move', (e) => { e.value = 'zz'; });
  await pg.tap('#rn-keypad [data-k="go"]');
  await wait(100);
  const g1 = await rect(pg, 'rn-fb'), r1 = await rect(pg, 'rn-move');
  check(/notation/.test(await pg.$eval('#rn-fb', (e) => e.textContent)) && g1.bottom <= r1.top && await inView(pg, 'rn-fb'),
    `${tag} streak: message above the move box, in view`);
  check(Math.abs(r1.top - r0.top) < 1, `${tag} streak: move box didn't move`, `${r0.top} → ${r1.top}`);
  await pg.screenshot({ path: `/tmp/fbpos-streak-${vp.width}.png` });
  await pg.close();
}

check(!errors.length, 'no page errors', errors.join(' | '));
await b.close();
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
