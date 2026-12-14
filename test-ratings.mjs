// Settings → "Hide ratings and high scores" (December 2026): off by default; on, no rating, rating
// change, puzzle rating, rating chart or high score shows anywhere (Tactics strip and puzzle info,
// Stats, Blind storm/streak, drills, Games vs Maia, Endgames), already on the first paint after a
// reload; the ratings are still calculated and kept; off again, everything is back.
// Needs dist/ served on :8765.   node test-ratings.mjs
import puppeteer from 'puppeteer-core';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };

const now = Date.now(), day = 864e5;
// some of everything: Tactics ratings with history, a game vs Maia, a drill run, a storm run
const progress = {
  app: 'visuallychess', format: 2,
  attempts: [
    { u: 'a1', id: '00008', h: 6, ok: true, t: now - 2 * day, d: 12, pr: 1700, prd: 80, th: ['fork'] },
    { u: 'a2', id: '0000D', h: 6, ok: true, t: now - day, d: 9, pr: 1650, prd: 80, th: ['fork'] },
    { u: 'a3', id: '0009B', h: 6, ok: false, t: now - 3600e3, d: -8, pr: 1600, prd: 80, th: ['fork'] },
  ],
  ratings: { 6: { r: 1713, rd: 90, vol: 0.09, n: 3, w: 2, best: 1721, hist: [[now - 2 * day, 1512, 300], [now - day, 1721, 150], [now - 3600e3, 1713, 90]] } },
  maia: { blind: { r: 1640, rd: 90, vol: 0.06 }, games: [{ u: 'g1', t: now - day, color: 'white', view: 'blind', elo: 1600, score: 1, reason: 'Checkmate', plies: 41, peeks: 0, rated: true, before: 1600, after: 1640 }] },
  drills: [{ u: 'd1', t: now - day, d: 'colour', s: 23, m: 1 }],
  pzruns: [{ u: 'r1', t: now - day, m: 'storm', s: 14, end: 'time', hi: 1830 }],
};

const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const errors = [];
const ctx = await b.createBrowserContext();
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(String(e)));
await page.setViewport({ width: 1280, height: 900 });
await page.evaluateOnNewDocument((p) => {
  try {
    if (!localStorage.getItem('bt.v1.progress')) {
      localStorage.setItem('bt.v1.progress', JSON.stringify(p));
      localStorage.setItem('bt.v1.tab', 'settings');
    }
  } catch { /* */ }
  // the class on <html> as the page is first drawn (before the app's own code has run on load)
  document.addEventListener('DOMContentLoaded', () => { window.__firstPaintNoRatings = document.documentElement.classList.contains('no-ratings'); });
}, progress);
const open = async () => {
  await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__bt && window.__bt.runs && window.__bt.pl !== undefined, { timeout: 60e3 });
  await wait(300);
};
await open();
const vis = (sel) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; }).catch(() => false);
const text = (sel) => page.$eval(sel, (e) => e.textContent).catch(() => '');
const visibleText = (sel) => page.$eval(sel, (e) => e.innerText).catch(() => '');
const go = async (tab) => { await page.evaluate((t) => window.__bt.showTab(t), tab); await wait(250); };
const off = () => page.evaluate(() => document.documentElement.classList.contains('no-ratings'));

// --------------------------------------------------------------- default ---
check(await vis('#set-noratings') && !(await page.$eval('#set-noratings', (e) => e.checked)), 'Settings: the switch is there, off by default');
check(/Ratings & high scores/.test(await text('#ratings-box h2')), 'its own box: Ratings & high scores');
check(!(await off()), 'off: no class on <html>');
await go('train');
check(await vis('#r-val'), 'off: the rating shows in the Tactics strip', await text('#r-val'));
await go('stats');
await wait(300);
check(await vis('#st-tactics th.rt') && /1713/.test(await visibleText('#rt-t')), 'off: Stats shows the Tactics rating', await visibleText('#rt-t'));
check(await vis('#chart-t') && await vis('#st-runs') && await vis('#st-drills'), 'off: charts, storm/streak and drill high scores in Stats');
check(/Last 7 days/.test(await visibleText('#st-sum-list')) && !(await vis('#st-sum .rt-only')), 'off: overview with the ratings of the last 7 days, no "hidden" note');
await go('storm');
check(/High score 14/.test(await visibleText('#rn-hs')), 'off: storm high score in its strip', await visibleText('#rn-hs'));
await go('games');
check(/You · 16\d\d/.test(await text('#pl-bottom')), 'off: Games vs Maia shows your rating', await text('#pl-bottom'));
const histOff = await visibleText('#pl-list');
check(/1640/.test(histOff) && /\+40/.test(histOff), 'off: game history with rating and change', histOff);

// ------------------------------------------------------------ switch on ---
await go('settings');
await page.click('#set-noratings');
await wait(200);
check(await off(), 'on: the class is on <html>');
const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('bt.v1.settings')).hideRatings);
check(saved === true, 'on: saved in the settings');
await page.screenshot({ path: '/tmp/ratings-settings.png' });

await go('train');
await page.waitForFunction(() => window.__bt.cur, { timeout: 30e3 });
check(!(await vis('#r-val')) && !(await vis('#r-delta')), 'Tactics: no rating or change in the strip');
// game info while solving names no puzzle rating
await page.evaluate(() => window.__bt.tune('train', true)); await wait(150);
await page.evaluate(() => { const c = document.getElementById('set-info'); if (!c.checked) c.click(); });
await page.evaluate(() => window.__bt.tune('train', false)); await wait(150);
const info = await visibleText('#info');
check(/Themes appear once you finish/.test(info) && !/Rating and themes/.test(info), 'puzzle info: no rating promised', info.replace(/\s+/g, ' ').slice(0, 160));
await page.screenshot({ path: '/tmp/ratings-train.png' });

await go('stats');
await wait(300);
const statsTxt = await visibleText('#pane-stats');
check(!(await vis('#st-tactics th.rt')) && !/1713|1721/.test(statsTxt), 'Stats: no rating or best column', '');
check(!(await vis('#chart-t')) && !(await vis('#chart-o')) && !(await vis('#chart-m')), 'Stats: no rating charts');
check(!(await vis('#st-runs')) && !(await vis('#st-drills')), 'Stats: no storm/streak or drill high scores');
check(!/Last 7 days|Drill high scores|Storm & streak/.test(await visibleText('#st-sum-list')), 'Stats overview: only today', await visibleText('#st-sum-list'));
check(await vis('#st-sum .rt-only'), 'Stats: a note that ratings are hidden, with a link to Settings');
check(/Puzzles/.test(statsTxt) && /\b3\b/.test(await visibleText('#rt-t')) && /67%/.test(await visibleText('#rt-t')), 'Stats: puzzle counts and % solved stay', await visibleText('#rt-t'));
check(!/1640/.test(await visibleText('#rt-m')) && /100%/.test(await visibleText('#rt-m')), 'Stats: games vs Maia without rating, score stays', await visibleText('#rt-m'));
check(!/14\b/.test(statsTxt.replace(/Today[^\n]*/, '')), 'Stats: no storm high score anywhere');
await page.screenshot({ path: '/tmp/ratings-stats.png', fullPage: true });

await go('storm');
check(!(await vis('#rn-hs')), 'storm: no high score in the strip');
await go('streak');
check(!(await vis('#rn-hs')), 'streak: no high score in the strip');
await go('drills');
check(!(await vis('#dr-best')), 'drills: no high score line');

await go('games');
check(await text('#pl-bottom') === 'You' && await text('#pl-top') === 'Maia-3', 'Games vs Maia: names without numbers', `${await text('#pl-bottom')} / ${await text('#pl-top')}`);
const histOn = await visibleText('#pl-list');
check(!/16\d\d|\+40/.test(histOn) && /Won vs Maia/.test(histOn), 'Games vs Maia: history without ratings', histOn);
check(await page.$eval('#pl-elo', (s) => s.options[0].textContent) === 'your rating (recommended)', 'Maia\'s rating choice names no number');
await page.screenshot({ path: '/tmp/ratings-games.png' });

await go('endgames');
check(await page.$eval('#eg-maia-elo', (s) => s.options[0].textContent) === 'your rating vs Maia', 'Endgames: Maia choice names no number');

// the ratings are still kept
const kept = await page.evaluate(() => window.__bt.progress.ratings[6]?.r);
check(Math.round(kept) === 1713, 'the ratings themselves are kept', String(kept));

// ---------------------------------------------------------------- reload ---
await open();
check(await page.evaluate(() => window.__firstPaintNoRatings) === true, 'after a reload: hidden from the first paint');

// ------------------------------------------------------------ switch off ---
await go('settings');
check(await page.$eval('#set-noratings', (e) => e.checked), 'after a reload: the switch is still on');
await page.click('#set-noratings');
await wait(200);
check(!(await off()), 'off again: class gone');
await go('train');
check(await vis('#r-val'), 'off again: the Tactics rating is back');
await go('games');
check(/You · 16\d\d/.test(await text('#pl-bottom')) && /1640/.test(await visibleText('#pl-list')), 'off again: Games vs Maia numbers back');
await go('stats'); await wait(300);
check(await vis('#chart-t') && /1713/.test(await visibleText('#rt-t')) && await vis('#st-runs'), 'off again: Stats ratings, charts and high scores back');
await go('storm');
check(await vis('#rn-hs'), 'off again: storm high score back');

check(!errors.length, 'no page errors', errors.join(' | '));
await b.close();
console.log(failures ? `\n${failures} FAILED` : '\nALL PASS');
process.exit(failures ? 1 : 0);
