// Offline support. Two caches:
//  - shell (app code, styles, icons): renewed on every deploy, refreshed in the background;
//  - data (puzzle file named by its content hash, engine wasm): kept across deploys, so a
//    code update never re-downloads the multi-megabyte puzzle file.
const SHELL_CACHE = 'bt-shell-20261212134421', DATA_CACHE = 'bt-data';
const SHELL = ['./', 'index.html', 'app.js', 'app.css', 'manifest.webmanifest', 'knight-192.png', 'knight-512.png',
  'knight-180.png', 'openings.json', 'endgames.json', 'stockfish-19-lite-single.js', 'maia-worker.js'].concat(["games.json"]);   // + files of features that are switched on (build.mjs)
const DATA = ['puzzles-91c63ecb90.json', 'stockfish-19-lite-single.wasm'];
// Maia-3 (22 MB) is only downloaded when you first use it, then kept like the data files.
const ON_DEMAND = ['maia3-5m-q8.onnx', 'ort-wasm-simd-1.31.1.wasm'];
self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    // cache: 'reload' skips the browser's HTTP cache, which could otherwise hand back last
    // deploy's app.css/app.js and lock the old version into the new shell cache.
    await (await caches.open(SHELL_CACHE)).addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })));
    const data = await caches.open(DATA_CACHE);
    for (const url of DATA) if (!(await data.match(url))) await data.add(new Request(url, { cache: 'reload' }));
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
    const shell = await caches.open(SHELL_CACHE);
    const hit = await shell.match(e.request, { ignoreSearch: true });
    const fresh = fetch(e.request, { cache: 'no-cache' }).then((res) => {   // revalidate, never a stale HTTP copy
      if (res.ok) shell.put(e.request, res.clone());
      return res;
    }).catch(() => hit);
    return hit || fresh;
  })());
});
