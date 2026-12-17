// Home → Send feedback (src/feedback.js): links from Home and About, the form (message required,
// address optional and checked, at most 2,000 characters), what is sent to the sync function (only
// the message, the address, the build number and the two spam-trap fields; never sooner than 3
// seconds after the page opened), the thank-you, and what people see when sending fails (the
// message stays). The sync function is answered from here (request interception), so nothing
// leaves the test machine.   Needs dist/ on :8765.   node test-feedback.mjs
import puppeteer from 'puppeteer-core';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const errors = [];
const sent = [];
let answer = { status: 200, body: { ok: true } };   // what the fake sync function answers; null = no connection
async function open({ width = 1280, height = 900 } = {}) {
  const ctx = await b.createBrowserContext();
  const page = await ctx.newPage(); await page.setViewport({ width, height });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/jsdelivr|Failed to load resource/.test(m.text() + (m.location()?.url || ''))) errors.push(m.text()); });
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    if (!/\.functions\.fnc\.fr-par\.scw\.cloud$/.test(new URL(req.url()).hostname)) return req.continue();
    if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: { 'access-control-allow-origin': 'http://localhost:8765', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'Content-Type' } });
    sent.push({ at: Date.now(), type: req.headers()['content-type'], body: JSON.parse(req.postData() || 'null') });
    if (!answer) return req.abort('connectionrefused');
    req.respond({ status: answer.status, contentType: 'application/json', headers: { 'access-control-allow-origin': 'http://localhost:8765' }, body: JSON.stringify(answer.body) });
  });
  await page.goto('http://localhost:8765/', { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__bt, { timeout: 60000 });
  return page;
}
const shown = (page, sel) => page.$eval(sel, (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length)).catch(() => false);
const text = (page, sel) => page.$eval(sel, (e) => e.textContent.trim()).catch(() => '');
const tab = (page) => page.evaluate(() => window.__bt.tab);
const feedbackSent = () => sent.filter((x) => x.body?.op === 'feedback');
async function typeIn(page, sel, value) {
  await page.$eval(sel, (e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, value);
}

// ---- links
let page = await open();
check(await tab(page) === 'home', 'first visit: home');
const more = await page.$$eval('#pane-home .home-more', (bs) => bs.map((x) => x.querySelector('[data-go]')?.dataset.go));
check(more.join() === 'install,about,feedback', 'Home: install, about and feedback boxes', more.join());
check(await page.$$eval('#pane-home .home-more', (bs) => new Set(bs.map((x) => x.getBoundingClientRect().top)).size === 1), 'on a computer the three boxes sit side by side');
await page.click('#pane-home [data-go="feedback"]'); await wait(200);
check(await tab(page) === 'feedback' && await shown(page, '#pane-feedback') && !(await shown(page, '#pane-home')), 'Send feedback → opens the Feedback page');
check(await page.$eval('#layout', (e) => e.classList.contains('noboard')), 'no board on the Feedback page');
check(await shown(page, '#fb-msg') && await shown(page, '#fb-email') && await shown(page, '#fb-send'), 'a message box, an address field and Send');
check(/optional/i.test(await text(page, 'label[for="fb-email"]')), 'the address is marked optional');
check(/only used to answer you/.test(await text(page, '.fb-privacy')) && /Scaleway, Paris/.test(await text(page, '.fb-privacy')) && /12 months/.test(await text(page, '.fb-privacy')), 'privacy line: what the address is for, where messages are kept, for how long');
check(await page.$eval('#fb-website', (e) => { const r = e.getBoundingClientRect(); return r.right < 0 || r.bottom < 0 || r.left > innerWidth; }) && await page.$eval('#fb-website', (e) => e.tabIndex === -1 && e.closest('[aria-hidden="true"]') != null), 'the spam-trap field is off screen, skipped by Tab and hidden from screen readers');
await page.click('#pane-feedback [data-go="home"]'); await wait(150);
check(await tab(page) === 'home', '← Home goes back');
await page.evaluate(() => window.__bt.showTab('about')); await wait(150);
await page.click('#pane-about [data-go="feedback"]'); await wait(150);
check(await tab(page) === 'feedback', 'About has a Send feedback link too');
await page.evaluate(() => window.__bt.showTab('settings')); await wait(150);
check(/Feedback you send .* Paris .* 12 months/.test(await text(page, '#privacy-box')), 'Settings → Privacy mentions feedback');

// ---- checks before sending
const opened = Date.now();
await page.evaluate(() => window.__bt.showTab('feedback')); await wait(150);
await page.click('#fb-send'); await wait(150);
check(/Write a message first/.test(await text(page, '#fb-note')) && feedbackSent().length === 0, 'Send with no message: asks for one, sends nothing');
await typeIn(page, '#fb-msg', 'The storm clock is too fast for me.');
check(await text(page, '#fb-note') === '', 'typing clears the warning');
await typeIn(page, '#fb-email', 'anna@example');
await page.click('#fb-send'); await wait(150);
check(/doesn't look right/.test(await text(page, '#fb-note')) && feedbackSent().length === 0, 'a bad address: says so, sends nothing');
await typeIn(page, '#fb-email', '');
await typeIn(page, '#fb-msg', 'x'.repeat(1850));
check(await text(page, '#fb-count') === '150 characters left', 'close to the limit: characters left', await text(page, '#fb-count'));
await typeIn(page, '#fb-msg', 'x'.repeat(2001));
check(await text(page, '#fb-count') === '1 character too many' && await page.$eval('#fb-count', (e) => e.classList.contains('bad')), 'over the limit: how many too many', await text(page, '#fb-count'));
await page.click('#fb-send'); await wait(150);
check(/too long/.test(await text(page, '#fb-note')) && feedbackSent().length === 0, 'too long: says so, sends nothing');

// ---- a message that goes through (and not before 3 seconds after the page opened)
await typeIn(page, '#fb-msg', '  The storm clock is too fast for me.\nCould it be 5 minutes?  ');
await page.click('#fb-send');
await page.waitForSelector('#fb-thanks:not([hidden])', { timeout: 8000 }).catch(() => {});
let x = feedbackSent().at(-1);
check(feedbackSent().length === 1 && x.at - opened >= 3000 && x.body.ms >= 3000, 'sent no sooner than 3 seconds after the page opened', `${x?.at - opened} ms, ms=${x?.body.ms}`);
check(x && Object.keys(x.body).sort().join() === 'build,email,message,ms,op,website' && x.body.message === 'The storm clock is too fast for me.\nCould it be 5 minutes?' && x.body.email === '' && x.body.website === '' && /^\d{4}\.\d{2}\.\d{2}(\.\d+)?$/.test(x.body.build),
  'it sends only the message (trimmed), the address, the version number and the spam traps', JSON.stringify(x?.body).slice(0, 200));
check(/^text\/plain/.test(x?.type || ''), 'as text/plain (no extra preflight request)');
check(await shown(page, '#fb-thanks') && !(await shown(page, '#fb-form')) && /Thank you/.test(await text(page, '#fb-thanks-text')) && !/by email/.test(await text(page, '#fb-thanks-text')), 'thank-you shown (no promise of an answer without an address)');
await page.click('#fb-again'); await wait(150);
check(await shown(page, '#fb-form') && await page.$eval('#fb-msg', (e) => e.value) === '', 'Send another message: an empty form again');
await typeIn(page, '#fb-msg', 'Love the blind storm!');
await typeIn(page, '#fb-email', ' anna@example.org ');
await wait(3100);
await page.click('#fb-send');
await page.waitForSelector('#fb-thanks:not([hidden])', { timeout: 8000 }).catch(() => {});
x = feedbackSent().at(-1);
check(feedbackSent().length === 2 && x.body.email === 'anna@example.org' && /by email/.test(await text(page, '#fb-thanks-text')), 'with an address: sent (trimmed), and the thank-you says an answer comes by email');

// ---- when sending fails, the message stays
await page.click('#fb-again'); await wait(100);
await typeIn(page, '#fb-msg', 'Third message');
await wait(3100);
for (const [a, re, what] of [[{ status: 429, body: { error: 'slow down' } }, /several messages in the last hour/, 'too many from this sender'],
  [{ status: 503, body: { error: 'full' } }, /try again tomorrow/, 'the daily limit'],
  [{ status: 401, body: { error: 'login' } }, /couldn't be sent \(error 401\)/, 'an older sync function without feedback'],
  [null, /no connection/, 'no connection']]) {
  answer = a;
  await page.click('#fb-send'); await wait(600);
  check(re.test(await text(page, '#fb-note')) && await page.$eval('#fb-msg', (e) => e.value) === 'Third message' && await shown(page, '#fb-form') && !(await page.$eval('#fb-send', (e) => e.disabled)),
    `${what}: says so, and the message stays`, await text(page, '#fb-note'));
}
answer = { status: 200, body: { ok: true } };

// ---- the page comes back after a reload; phone layout
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__bt, { timeout: 60000 });
check(await tab(page) === 'feedback', 'a reload keeps you on the Feedback page');
const phone = await open({ width: 390, height: 844 });
await phone.evaluate(() => window.__bt.showTab('feedback')); await wait(200);
check(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'phone: nothing sticks out sideways');
check(await phone.$eval('#fb-msg', (e) => e.getBoundingClientRect().width > 300) && await phone.$eval('#fb-email', (e) => e.getBoundingClientRect().width > 300), 'phone: message box and address field use the width');
await phone.evaluate(() => window.__bt.showTab('home')); await wait(150);
check(await phone.$$eval('#pane-home .home-more', (bs) => new Set(bs.map((x) => Math.round(x.getBoundingClientRect().left))).size === 1), 'phone: the three boxes are stacked');
if (process.env.SHOTS) {
  await phone.evaluate(() => window.__bt.showTab('feedback')); await wait(150);
  await phone.screenshot({ path: `${process.env.SHOTS}/feedback-phone.png`, fullPage: true });
  await page.evaluate(() => window.__bt.showTab('home')); await wait(150);
  await page.screenshot({ path: `${process.env.SHOTS}/home-desktop.png`, fullPage: true });
}

check(errors.length === 0, 'no page errors', errors.join(' | ').slice(0, 300));
await b.close();
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
