// Offline support. Two caches:
//  - shell (app code, styles, icons): renewed on every deploy, refreshed in the background;
//  - data (puzzle files named by their content hash, engine files): kept across deploys, so a code
//    update never downloads puzzles again.
// Nothing big downloads at install: the page stores each puzzle file (starter set, pool parts) in the
// data cache itself when it first needs it (src/puzzlestore.js), and the engines go in when first used.
// The small puzzle index is part of the shell, so the app starts offline.
const SHELL_CACHE = 'bt-shell-__BUILD__', DATA_CACHE = 'bt-data';
const SHELL = ['./', 'index.html', 'app.js', 'app.css', 'manifest.webmanifest', 'knight-192.png', 'knight-512.png',
  'knight-180.png', 'openings.json', 'endgames.json', 'stockfish-19-lite-single.js', 'maia-worker.js', '__PUZZLE_INDEX__'].concat(/*EXTRA_SHELL*/[]);   // + files of features that are switched on (build.mjs)
// every puzzle file of this version (build.mjs): files of older versions are deleted from the data cache
const DATA = /*PUZZLE_FILES*/[];
// Downloaded the first time they are used, then kept like the data files: Stockfish (1.8 MB, when
// its switch is turned on or an endgame starts) and Maia-3 (22 MB, the first game against it).
const ON_DEMAND = ['stockfish-19-lite-single.wasm', 'maia3-5m-q8.onnx', '__ORT_WASM__'];
const PUZZLE_FILE = /\/puzzles\/[a-z0-9-]+\.json$/;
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
    const keep = new Set([...DATA, ...ON_DEMAND].map((u) => new URL(u, self.registration.scope).href));
    for (const req of await data.keys()) if (!keep.has(req.url)) await data.delete(req);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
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
    const hit = await shell.match(e.request, { ignoreSearch: true });
    const fresh = fetch(e.request, { cache: 'no-cache' }).then((res) => {   // revalidate, never a stale HTTP copy
      if (res.ok) shell.put(e.request, res.clone());
      return res;
    }).catch(() => hit);
    return hit || fresh;
  })());
});
