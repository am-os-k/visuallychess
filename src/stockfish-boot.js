// The worker that runs Stockfish (stockfish.js 19, lite single-threaded; GPL-3.0). It first gets the
// engine's .wasm (1.8 MB): from jsDelivr when its copy arrives with the right sha256 (src/cdn.js),
// otherwise the copy beside this script on this host. Then it loads stockfish.js, whose request for its
// .wasm is answered with those bytes, and hands it the messages that came in meanwhile.
// (stockfish.js would take another .wasm address only after the '#' of its own address, which a
// service worker's cached copy of the script doesn't keep.)
import { fromCdn } from './cdnfetch.js';

const STOCKFISH = __STOCKFISH_CDN__;   // { cdn, sha256 } or null (build.mjs)
const OWN = new URL('stockfish-19-lite-single.wasm', self.location.href).href;
const early = [];
self.onmessage = (e) => { early.push(e.data); };

(async () => {
  const bytes = await fromCdn(STOCKFISH);
  const fetch0 = self.fetch.bind(self);
  self.fetch = (url, init) => {
    if (!/\.wasm$/.test(String(url))) return fetch0(url, init);
    if (!bytes) return fetch0(OWN, init);
    return Promise.resolve(new Response(bytes, { status: 200, headers: { 'Content-Type': 'application/wasm' } }));
  };
  self.onmessage = null;   // stockfish.js only sets its own handler when there is none
  importScripts('stockfish-19-lite-single.js');
  for (const data of early) self.onmessage?.({ data });
})();
