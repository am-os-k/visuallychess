// The engines' files from jsDelivr (src/cdn.js), counted on both servers: Maia's runtime + model and
// Stockfish's .wasm come from the CDN and nothing from the app's host; they are kept for offline use; a
// wrong copy, a CDN that is down or stalls, falls back to the app's own copy; whoever already has the
// own copy downloads nothing new; the installed app keeps Stockfish's CDN copy at start; inside a frame
// (no offline copy) the CDN serves them too.
// Serves dist/ itself on :8771 and plays jsDelivr on :8772 (https, self-signed: Chrome is told that
// cdn.jsdelivr.net is 127.0.0.1:8772 and to accept the certificate).
//   node test-cdn.mjs
import puppeteer from 'puppeteer-core';
import { createServer } from 'node:http';
import { createServer as createHttps } from 'node:https';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { MODEL_CDN, STOCKFISH_CDN, ortCdnUrl } from './src/cdn.js';

const PORT = 8771, CDN_PORT = 8772, URL = `http://localhost:${PORT}/`, DIST = new globalThis.URL('./dist/', import.meta.url).pathname;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (ok, msg, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}${extra ? ' — ' + extra : ''}`); if (!ok) fails++; };

const ORT_VER = JSON.parse(readFileSync('node_modules/onnxruntime-web/package.json', 'utf8')).version;
const ORT = `ort-wasm-simd-${ORT_VER}.wasm`, MODEL = 'maia3-5m-q8.onnx', SF = 'stockfish-19-lite-single.wasm';
const CDN_URL = { [ORT]: ortCdnUrl(ORT_VER), [MODEL]: MODEL_CDN.url, [SF]: STOCKFISH_CDN.url };
const read = (f) => readFileSync(join(DIST, f), 'utf8');
check([ORT, MODEL, SF].every((f) => existsSync(join(DIST, f))), 'dist/ still holds the own copies');
check(read('maia-worker.js').includes(MODEL_CDN.url) && read('app.js').includes(STOCKFISH_CDN.url)
  && Object.values(CDN_URL).every((u) => read('sw.js').includes(u)), 'the build points the worker, the page and sw.js at the CDN');
check(/connect-src[^;]*https:\/\/cdn\.jsdelivr\.net/.test(read('index.html')), 'CSP allows cdn.jsdelivr.net');
check(/jsDelivr/.test(read('index.html').match(/id="privacy-box"[\s\S]*?<\/div>/)?.[0] || ''), 'the Privacy box names jsDelivr');

// ------------------------------------------------------------ app host ---
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.wasm': 'application/wasm', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const hits = new Map();
let server = null;
function serve() {
  server = createServer((req, res) => {
    const path = decodeURIComponent(new globalThis.URL(req.url, URL).pathname);
    hits.set(path.slice(1), (hits.get(path.slice(1)) || 0) + 1);
    const file = join(DIST, path.endsWith('/') ? path + 'index.html' : path);
    if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(readFileSync(file));
  });
  return new Promise((r) => server.listen(PORT, r));
}
const stop = () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); });

// ------------------------------------------------- jsDelivr stand-in ---
const tmp = mkdtempSync(join(tmpdir(), 'cdn-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=cdn.jsdelivr.net',
  '-keyout', join(tmp, 'key.pem'), '-out', join(tmp, 'cert.pem')], { stdio: 'ignore' });
const BY_PATH = Object.fromEntries(Object.entries(CDN_URL).map(([f, u]) => [new globalThis.URL(u).pathname, f]));
// ok | down (503) | bad (one byte changed) | stall (stops halfway); bad and stall only for the file in `target`
let mode = 'ok', target = MODEL;
const cdnHits = new Map();
const cdnSrv = createHttps({ key: readFileSync(join(tmp, 'key.pem')), cert: readFileSync(join(tmp, 'cert.pem')) }, (req, res) => {
  const f = BY_PATH[new globalThis.URL(req.url, 'https://cdn.jsdelivr.net').pathname];
  if (!f) { res.writeHead(404, { 'Access-Control-Allow-Origin': '*' }); res.end(); return; }
  cdnHits.set(f, (cdnHits.get(f) || 0) + 1);
  if (mode === 'down') { res.writeHead(503, { 'Access-Control-Allow-Origin': '*' }); res.end('down'); return; }
  let body = readFileSync(join(DIST, f));
  res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': f.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream',
    'Cache-Control': 'public, max-age=31536000, s-maxage=31536000, immutable', 'Content-Length': body.length });
  if (f === target && mode === 'bad') { body = Buffer.from(body); body[body.length >> 1] ^= 0xff; }
  if (f === target && mode === 'stall') { res.write(body.subarray(0, body.length >> 1)); return; }   // never ends
  res.end(body);
});
await new Promise((r) => cdnSrv.listen(CDN_PORT, r));
await serve();

const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new',
  args: ['--no-sandbox', `--host-resolver-rules=MAP cdn.jsdelivr.net 127.0.0.1:${CDN_PORT}`, '--ignore-certificate-errors', '--no-proxy-server'] });
const errors = [];
async function open(ctx, { installed = false } = {}) {
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  if (installed) await page.evaluateOnNewDocument(() => Object.defineProperty(navigator, 'standalone', { get: () => true }));
  await page.goto(URL, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__bt && navigator.serviceWorker.controller, { timeout: 30000 });
  return page;
}
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const race = (p, t) => Promise.race([p, new Promise((r) => setTimeout(() => r('timeout'), t))]).catch((e) => 'error: ' + e.message);
// Maia loads and answers the first move of a game; Stockfish starts and finds a move
const maiaPlays = (page, t = 120000) => page.evaluate((fen, t) => {
  const go = (async () => { await window.__bt.maia.load(); return (await window.__bt.maia.pick({ fen, elo: 1500 })).uci; })();
  return Promise.race([go, new Promise((r) => setTimeout(() => r('timeout'), t))]).catch((e) => 'error: ' + e.message);
}, START, t);
const sfPlays = (page, t = 90000) => race(page.evaluate((fen) => window.__bt.sfBest(fen), START), t);
const isMove = (u) => /^[a-h][1-8][a-h][1-8]$/.test(u);
const cached = (page) => page.evaluate(async () => (await (await caches.open('bt-data')).keys()).map((r) => r.url));
const FILES = [ORT, MODEL, SF];
const snap = () => Object.fromEntries(FILES.flatMap((f) => [[f, hits.get(f) || 0], ['cdn:' + f, cdnHits.get(f) || 0]]));
// downloads since s: { own: {file: n}, cdn: {file: n} } (only files with n > 0)
const since = (s) => {
  const n = snap(), own = {}, cdn = {};
  for (const f of FILES) { if (n[f] - s[f]) own[f] = n[f] - s[f]; if (n['cdn:' + f] - s['cdn:' + f]) cdn[f] = n['cdn:' + f] - s['cdn:' + f]; }
  return { own, cdn, str: `own ${JSON.stringify(own)} cdn ${JSON.stringify(cdn)}` };
};
const same = (a, files) => Object.keys(a).sort().join() === files.slice().sort().join() && Object.values(a).every((v) => v === 1);
const none = (a) => !Object.keys(a).length;

// ---------------------------------------- 1. first use, CDN up ---
let ctx = await b.createBrowserContext();
let page = await open(ctx);
let s = snap();
let mv = await maiaPlays(page), sf = await sfPlays(page);
let d = since(s);
check(isMove(mv) && isMove(sf), 'Maia and Stockfish play with the files from the CDN', `${mv} ${sf}`);
check(same(d.cdn, FILES) && none(d.own), 'all three files from the CDN, none from the app host', d.str);
await wait(1500);   // sw.js checks the sha256 before keeping a file
let keys = await cached(page);
check(FILES.every((f) => keys.includes(CDN_URL[f])), 'all three kept in the offline copy (CDN addresses)');

// ------------------------------------------- 2. next visit, then offline ---
await page.close();
s = snap();
page = await open(ctx);
mv = await maiaPlays(page); sf = await sfPlays(page);
d = since(s);
check(isMove(mv) && isMove(sf) && none(d.cdn) && none(d.own), 'next visit: both play, nothing downloaded again', `${mv} ${sf} ${d.str}`);
await page.close();
await stop(); mode = 'down';
page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(URL, { waitUntil: 'networkidle0' }).catch(() => {});
await page.waitForFunction(() => window.__bt, { timeout: 30000 }).catch(() => {});
mv = await maiaPlays(page, 60000); sf = await sfPlays(page, 60000);
check(isMove(mv) && isMove(sf), 'offline (both servers away): both play from the offline copy', `${mv} ${sf}`);
await serve(); mode = 'ok';
await ctx.close();

// ------------------------------- 3. wrong copies on the CDN: own files ---
for (const f of [MODEL, SF]) {
  ctx = await b.createBrowserContext();
  page = await open(ctx);
  mode = 'bad'; target = f; s = snap();
  mv = f === MODEL ? await maiaPlays(page) : await sfPlays(page);
  d = since(s);
  check(isMove(mv), `wrong ${f} on the CDN: the engine still plays`, mv);
  check(d.own[f] === 1 && d.cdn[f] === 1 && Object.keys(d.own).length === 1, `${f} came from the app host, everything else from the CDN`, d.str);
  await wait(1500);
  keys = await cached(page);
  check(!keys.includes(CDN_URL[f]) && keys.some((k) => k.endsWith('/' + f)), 'the wrong copy is not kept, the own copy is', keys.map((k) => k.split('/').pop()).join(' '));
  mode = 'ok'; target = MODEL;
  await ctx.close();
}

// --------------------------------------------- 4. CDN down: own copies ---
ctx = await b.createBrowserContext();
page = await open(ctx);
mode = 'down'; s = snap();
mv = await maiaPlays(page); sf = await sfPlays(page);
d = since(s);
check(isMove(mv) && isMove(sf) && same(d.own, FILES), 'CDN down: both play with the app host\'s files', `${mv} ${sf} ${d.str}`);
// ------------- 5. a player who already has the own copies (from before the CDN) ---
await page.close();
mode = 'ok'; s = snap();
page = await open(ctx);
mv = await maiaPlays(page); sf = await sfPlays(page);
d = since(s);
check(isMove(mv) && isMove(sf) && none(d.cdn) && none(d.own), 'already kept from the app host: nothing downloaded again', `${mv} ${sf} ${d.str}`);
await ctx.close();

// ------------------------------------------- 6. CDN stalls halfway ---
ctx = await b.createBrowserContext();
page = await open(ctx);
mode = 'stall'; target = MODEL; s = snap();
const t0 = Date.now();
mv = await maiaPlays(page);
d = since(s);
check(isMove(mv) && d.own[MODEL] === 1, 'CDN stalls: after a pause Maia plays with the own model', `${mv} after ${Math.round((Date.now() - t0) / 1000)} s ${d.str}`);
mode = 'ok';
await ctx.close();

// ------------------------- 7. installed app: Stockfish kept at start ---
ctx = await b.createBrowserContext();
s = snap();
page = await open(ctx, { installed: true });
await page.waitForFunction(async () => (await (await caches.open('bt-data')).keys()).some((r) => /stockfish/.test(r.url)), { timeout: 90000, polling: 1000 }).catch(() => {});
await wait(500);
d = since(s);
keys = await cached(page);
check(keys.includes(CDN_URL[SF]) && d.cdn[SF] === 1 && !d.own[SF], 'installed app: Stockfish from the CDN kept for offline at start', d.str);
await ctx.close();

// ----------------------------- 8. in a frame (no offline copy): CDN too ---
const frameSrv = createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'text/html' }); r.end(`<iframe src="${URL}" width="1200" height="800"></iframe>`); });
await new Promise((r) => frameSrv.listen(PORT + 2, r));
ctx = await b.createBrowserContext();
const host = await ctx.newPage();
host.on('pageerror', (e) => errors.push(String(e)));
await host.goto(`http://127.0.0.1:${PORT + 2}/`, { waitUntil: 'networkidle0' });
const fr = host.frames().find((x) => x.url().startsWith(URL));
await fr.waitForFunction(() => window.__bt, { timeout: 30000 });
s = snap();
mv = await maiaPlays(fr); sf = await sfPlays(fr);
d = since(s);
check(isMove(mv) && isMove(sf) && same(d.cdn, FILES) && none(d.own), 'in a frame: both play with the CDN\'s files', `${mv} ${sf} ${d.str}`);
await ctx.close(); frameSrv.close();

check(!errors.length, `no page errors${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
await b.close();
await stop(); cdnSrv.closeAllConnections?.(); cdnSrv.close();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
