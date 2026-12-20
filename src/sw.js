// Offline support. Two caches:
//  - shell (app code, styles, icons): renewed on every deploy, refreshed in the background;
//  - data (puzzle files named by their content hash, engine files): kept across deploys, so a code
//    update never downloads puzzles again.
// Nothing big downloads at install: the page stores each puzzle file (starter set, pool parts) in the
// data cache itself when it first needs it (src/puzzlestore.js), and the engines go in when first used.
// The small puzzle index is part of the shell, so the app starts offline.
const SHELL_CACHE = 'bt-shell-__BUILD__', DATA_CACHE = 'bt-data';
const SHELL = ['./', 'index.html', 'redirect.js', 'app.js', 'app.css', 'manifest.webmanifest', 'knight-192.png', 'knight-512.png',
  'knight-180.png', 'openings.json', 'stockfish-19-lite-single.js', 'stockfish-boot.js', 'maia-worker.js', '__PUZZLE_INDEX__'].concat(/*EXTRA_SHELL*/[]);   // + files of features that are switched on (build.mjs)
// every puzzle file of this version (build.mjs; the endgame trainer's position parts too): files of
// older versions are deleted from the data cache
const DATA = /*PUZZLE_FILES*/[];
// Downloaded the first time they are used, then kept like the data files: Stockfish (1.8 MB, when
// its switch is turned on or an endgame starts), Maia-3 (22 MB, the first game against it) and the
// Memorisation games' stored evaluations (named by their content: the first game shown with Stockfish on).
const ON_DEMAND = ['stockfish-19-lite-single.wasm', 'maia3-5m-q8.onnx', '__ORT_WASM__'].concat(/*MEMO_EVALS*/[]);
const PUZZLE_FILE = /\/puzzles\/[a-z0-9-]+\.json$/;
// The links to one page of the app (src/links.js: install.html, knight-moves.html …, opened as /install …)
// are copies of index.html: they are answered with the offline copy's index.html (also offline).
const LINK_FILES = /*LINK_FILES*/[];
const linkPage = (url) => { const n = url.pathname.slice(url.pathname.lastIndexOf('/') + 1).replace(/\.html$/, ''); return LINK_FILES.includes(n); };
// The engines' files on jsDelivr (src/cdn.js) -> [the same file on this host, its sha256]. Kept like ON_DEMAND.
const CDN = /*CDN*/{};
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
