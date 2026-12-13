// Stockfish (WASM, lite single-threaded) in a Web Worker, plus the Lichess tablebase.
import { fromCdn } from './cdnfetch.js';

/** Can this browser run Stockfish and Maia? Both are WebAssembly built with SIMD (Safari and iOS 16.4,
 *  Chrome and Edge 91, Firefox 89, Samsung Internet 16 or newer); older browsers get a clear message. */
let simd = null;
export function wasmSimd() {
  if (simd == null) {
    try {   // a tiny module with one SIMD instruction (as wasm-feature-detect checks it)
      simd = typeof WebAssembly === 'object' && WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3,
        2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
    } catch { simd = false; }
  }
  return simd;
}
export const TOO_OLD = 'it needs a newer browser, at least Safari or iOS 16.4, Chrome 91 or Firefox 89';

// Stockfish's .wasm (1.8 MB) comes from jsDelivr when its copy arrives with the right sha256, otherwise
// from this host: stockfish-boot.js (src/stockfish-boot.js) gets it, then starts stockfish.js with it.
const STOCKFISH = typeof __STOCKFISH_CDN__ !== 'undefined' ? __STOCKFISH_CDN__ : null;   // { cdn, sha256 } (build.mjs)
/** The installed app keeps Stockfish for offline use at start: the CDN's copy (sw.js keeps it when it
 *  is right) or, failing that, keep(the file on this host). */
export async function keepStockfish(keep) {
  if (!(await fromCdn(STOCKFISH))) await keep('stockfish-19-lite-single.wasm');
}

export class Engine {
  constructor(url = 'stockfish-boot.js') {
    this.url = url; this.w = null; this.ready = null; this.listeners = []; this.loaded = false;
    this.queue = Promise.resolve();
  }
  start() {
    if (this.ready) return this.ready;
    this.ready = new Promise((resolve, reject) => {
      if (!wasmSimd()) { reject(new Error(TOO_OLD)); return; }
      try { this.w = new Worker(this.url); } catch (e) { reject(new Error('the engine is not allowed to run here')); return; }
      // (its 1.8 MB comes the first time it is used, so a slow connection gets a minute)
      const timer = setTimeout(() => reject(new Error('the engine did not start')), 60000);
      this.w.onerror = () => { clearTimeout(timer); reject(new Error('the engine could not load')); };
      this.w.onmessage = (e) => { const line = String(e.data); for (const l of this.listeners.slice()) l(line); };
      this.until('uci', (l) => l === 'uciok')
        .then(() => this.until('isready', (l) => l === 'readyok'))
        .then(() => { clearTimeout(timer); this.loaded = true; resolve(); });
    });
    this.ready.catch(() => { this.ready = null; });
    return this.ready;
  }
  until(cmd, test) {
    return new Promise((res) => {
      const fn = (l) => { if (test(l)) { this.listeners = this.listeners.filter((x) => x !== fn); res(l); } };
      this.listeners.push(fn);
      this.w.postMessage(cmd);
    });
  }
  /** Search a position. go = UCI go arguments, e.g. "depth 12" or "movetime 300"; multipv = number of
   *  best lines. Resolves {best (uci), score: {cp}|{mate} from the side to move, depth, pv, lines:
   *  [{score, depth, pv}] best first}. Searches run one at a time. */
  search(fen, go, multipv = 1) {
    const run = async () => {
      await this.start();
      if ((this.multipv || 1) !== multipv) { this.w.postMessage(`setoption name MultiPV value ${multipv}`); this.multipv = multipv; }
      return new Promise((resolve) => {
        const lines = [];
        const fn = (l) => {
          if (l.startsWith('info') && l.includes(' score ')) {
            const m = / score (cp|mate) (-?\d+)/.exec(l);
            if (m && !l.includes('bound')) {
              const i = Number(/ multipv (\d+)/.exec(l)?.[1] || 1) - 1;
              lines[i] = { score: m[1] === 'cp' ? { cp: Number(m[2]) } : { mate: Number(m[2]) },
                depth: Number(/ depth (\d+)/.exec(l)?.[1] || 0), pv: / pv (.+)$/.exec(l)?.[1].split(' ') || [] };
            }
          } else if (l.startsWith('bestmove')) {
            this.listeners = this.listeners.filter((x) => x !== fn);
            const top = lines[0] || { score: null, depth: 0, pv: [] };
            resolve({ best: l.split(' ')[1], score: top.score, depth: top.depth, pv: top.pv, lines: lines.filter(Boolean) });
          }
        };
        this.listeners.push(fn);
        this.w.postMessage(`position fen ${fen}`);
        this.w.postMessage(`go ${go}`);
      });
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }
  newGame() { if (this.w) this.w.postMessage('ucinewgame'); }
  /** End the running search early; it still resolves, with the best move found so far. */
  stop() { if (this.w) this.w.postMessage('stop'); }
}

/** Score for the side to move, in pawns; mate = ±100 (minus distance). */
export const pawns = (s) => (!s ? 0 : s.mate != null ? (s.mate > 0 ? 100 - s.mate : -100 - s.mate) : s.cp / 100);

// ------------------------------------------------------------- tablebase ----
import { net } from './net.js';
let tbFailures = 0;
export const tbAvailable = () => !net.offline && tbFailures < 2;
/** Lichess tablebase (≤ 7 pieces): {category, dtm, dtz, moves:[{uci, san, category, dtm, dtz}]} best-first, or null. */
export async function tbProbe(fen, timeoutMs = 2500) {
  if (!tbAvailable()) return null;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(`https://tablebase.lichess.ovh/standard?fen=${encodeURIComponent(fen)}`, { signal: ctrl.signal });
    if (!r.ok) throw new Error(String(r.status));
    tbFailures = 0;
    return await r.json();
  } catch { tbFailures++; return null; } finally { clearTimeout(t); }
}
export const pieceCount = (fen) => fen.split(' ')[0].replace(/[^a-zA-Z]/g, '').length;
