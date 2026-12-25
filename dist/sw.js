// Offline support. Two caches:
//  - shell (app code, styles, icons): renewed on every deploy, refreshed in the background;
//  - data (puzzle files named by their content hash, engine files): kept across deploys, so a code
//    update never downloads puzzles again.
// Nothing big downloads at install: the page stores each puzzle file (starter set, pool parts) in the
// data cache itself when it first needs it (src/puzzlestore.js), and the engines go in when first used.
// The small puzzle index is part of the shell, so the app starts offline.
const SHELL_CACHE = 'bt-shell-20261225142500', DATA_CACHE = 'bt-data';
const SHELL = ['./', 'index.html', 'redirect.js', 'app.js', 'app.css', 'manifest.webmanifest', 'knight-192.png', 'knight-512.png',
  'knight-180.png', 'openings.json', 'stockfish-19-lite-single.js', 'stockfish-boot.js', 'maia-worker.js', 'puzzles/index-67e1fd4131.json'].concat(["games.json"]);   // + files of features that are switched on (build.mjs)
// every puzzle file of this version (build.mjs; the endgame trainer's position parts too): files of
// older versions are deleted from the data cache
const DATA = ["puzzles/starter-32753d3eb9.json","puzzles/vs-1-c7d1231ddc.json","puzzles/vs-2-95c6e155be.json","puzzles/vs-3-8ee0046fd4.json","puzzles/vs-4-5f133340de.json","puzzles/vs-5-287efe7358.json","puzzles/vs-6-2222ba18ab.json","puzzles/vl-1-98e5e92e7a.json","puzzles/vl-2-61c7ef753b.json","puzzles/vl-3-d9a64a5f99.json","puzzles/vl-4-25eb389148.json","puzzles/vl-5-a841ff0507.json","puzzles/vl-6-c775e9a7ed.json","puzzles/ol-1-e063e2ae5f.json","puzzles/ol-2-e4ae6d6f5d.json","puzzles/ol-3-c0f875a9ad.json","puzzles/bt-1-13c212a8d1.json","puzzles/bt-2-d90b6867e4.json","puzzles/bt-3-b80e597df9.json","puzzles/bt-4-a818bdc3df.json","puzzles/bt-5-4f7c071b8e.json","puzzles/bt-6-6848373ae9.json","puzzles/bt-7-fafb689e0a.json","puzzles/bt-8-89554f3c55.json","puzzles/br-1-179fab82d3.json","puzzles/br-2-26d126cd47.json","puzzles/br-3-b9a5b90031.json","puzzles/br-4-2c89ffdd2b.json","puzzles/br-5-5fc912208b.json","puzzles/eg-starter-ab4190c8d2.json","puzzles/eg-vs-1-13109c8315.json","puzzles/eg-vs-2-2beb5f0102.json","puzzles/eg-vs-3-a2f8501ac6.json","puzzles/eg-vs-4-e9cabf018e.json","puzzles/eg-vs-5-e16d949fad.json","puzzles/eg-vs-6-6357115bb3.json","puzzles/eg-vl-1-30c8a1b96b.json","puzzles/eg-vl-2-36e7b8e160.json","puzzles/eg-vl-3-b37cffdfc6.json","puzzles/eg-vl-4-07cd25144d.json","puzzles/eg-vl-5-d187a07ccb.json","puzzles/eg-vl-6-ed13a59532.json","puzzles/eg-bt-1-1ddf06cff2.json","puzzles/eg-bt-2-925545ccb8.json","puzzles/eg-bt-3-e6b8bfcd87.json","puzzles/eg-bt-4-1fe9b4b958.json","puzzles/eg-bt-5-1044cdb5b8.json","puzzles/eg-bt-6-a72dfe3367.json","puzzles/eg-bt-7-14bf32b020.json","puzzles/eg-bt-8-128d373e4d.json","puzzles/eg-br-1-84c2a7227e.json","puzzles/eg-br-2-57c3b8d593.json","puzzles/eg-br-3-1f8c6b883b.json","puzzles/eg-br-4-06ce4ad7b1.json","puzzles/eg-br-5-337943414b.json"];
// Downloaded the first time they are used, then kept like the data files: Stockfish (1.8 MB, when
// its switch is turned on or an endgame starts), Maia-3 (22 MB, the first game against it) and the
// Memorisation games' stored evaluations (named by their content: the first game shown with Stockfish on).
const ON_DEMAND = ['stockfish-19-lite-single.wasm', 'maia3-5m-q8.onnx', 'ort-wasm-simd-1.31.1.wasm'].concat(["games-evals-c807a73f18.json"]);
const PUZZLE_FILE = /\/puzzles\/[a-z0-9-]+\.json$/;
// The links to one page of the app (src/links.js: install.html, knight-moves.html …, opened as /install …)
// are copies of index.html: they are answered with the offline copy's index.html (also offline).
const LINK_FILES = ["about","install","feedback","visualisation-tactics","opening-visualisation","blind-tactics","blind-storm","blind-streak","endgames","games","memorisation","stats","settings","coordinates","square-colours","diagonals","bishop-moves","knight-moves","visualization-tactics","opening-visualization","memorization","square-colors"];
const linkPage = (url) => { const n = url.pathname.slice(url.pathname.lastIndexOf('/') + 1).replace(/\.html$/, ''); return LINK_FILES.includes(n); };
// The engines' files on jsDelivr (src/cdn.js) -> [the same file on this host, its sha256]. Kept like ON_DEMAND.
const CDN = {"https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.wasm":["ort-wasm-simd-1.31.1.wasm","4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d"],"https://cdn.jsdelivr.net/gh/am-os-k/visuallychess@833d8b99bc08cbbbe22f483389997da75f3c1d9d/maia3-5m-q8.onnx":["maia3-5m-q8.onnx","40f9d609cdde5677d49e1ae64a86dffe8cb6eb71b9ea5c6ce59b83b41c01c7b6"],"https://cdn.jsdelivr.net/gh/am-os-k/visuallychess@833d8b99bc08cbbbe22f483389997da75f3c1d9d/stockfish-19-lite-single.wasm":["stockfish-19-lite-single.wasm","ee4f115bdb2d32cadf96cada104a05b5ec257d7ad6f57582190b49bc71f096de"]};
self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    // cache: 'reload' skips the browser's HTTP cache, which could otherwise hand back last
    // deploy's app.css/app.js and lock the old version into the new shell cache.
    await (await caches.open(SHELL_CACHE)).addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== SHELL_CACHE && k !== DATA_CACHE) await caches.delete(k);
    const data = await caches.open(DATA_CACHE);
    const keep = new Set([...DATA, ...ON_DEMAND].map((u) => new URL(u, self.registration.scope).href).concat(Object.keys(CDN)));
    for (const req of await data.keys()) if (!keep.has(req.url)) await data.delete(req);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (CDN[url.href]) { e.respondWith(fromCdn(e.request, ...CDN[url.href])); return; }
  if (url.origin !== location.origin) return;
  // Lichess's way back after a login: its address holds a one-time code, so never keep a copy
  if (url.pathname.endsWith('/lichess-login.html') || url.pathname.endsWith('/lichess-login.js')) return;
  e.respondWith((async () => {
    const dataCache = await caches.open(DATA_CACHE);
    const data = await dataCache.match(e.request);
    if (data) return data;                       // content-addressed: never stale
    if (ON_DEMAND.some((f) => url.pathname.endsWith('/' + f))) {
      const res = await fetch(e.request);
      if (res.ok) dataCache.put(e.request, res.clone());
      return res;
    }
    // a puzzle file not stored yet: the page stores it (never in the shell cache, never twice); the
    // index goes on to the shell cache like the app code
    if (PUZZLE_FILE.test(url.pathname) && !/\/index-[0-9a-f]+\.json$/.test(url.pathname)) return fetch(e.request);
    const shell = await caches.open(SHELL_CACHE);
    const req = e.request.mode === 'navigate' && linkPage(url) ? new Request(self.registration.scope) : e.request;
    const hit = await shell.match(req, { ignoreSearch: true });
    const fresh = fetch(req, { cache: 'no-cache' }).then((res) => {   // revalidate, never a stale HTTP copy
      if (res.ok) shell.put(req, res.clone());
      return res;
    }).catch(() => hit);
    return hit || fresh;
  })());
});
// An engine file from the CDN, kept after its first download if it has the right sha256 (a wrong copy is
// never kept; the app then takes this host's). Whoever already has this host's copy (from before the
// files moved to the CDN) gets that one: the same bytes, and the app checks again.
async function fromCdn(req, own, sha256) {
  const data = await caches.open(DATA_CACHE);
  const hit = (await data.match(req, { ignoreVary: true }))
    || (await data.match(new URL(own, self.registration.scope).href, { ignoreVary: true }));
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) {
    const copy = res.clone();
    copy.arrayBuffer().then(async (b) => {
      const d = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', b)), (x) => x.toString(16).padStart(2, '0')).join('');
      if (d === sha256) await data.put(req, new Response(b, { headers: { 'Content-Type': copy.headers.get('Content-Type') || 'application/octet-stream' } }));
    }).catch(() => { /* cut off or no room: downloaded again next time */ });
  }
  return res;
}
