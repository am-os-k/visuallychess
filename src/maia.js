// Main-thread side of Maia-3: download on request, then human-like moves at a chosen rating.
import { wasmSimd, TOO_OLD } from './engine.js';
export const MAIA_MB = 22;          // one-time download (ONNX Runtime 14.8 MB + model 7.2 MB)
export const MAIA_MIN = 600, MAIA_MAX = 2600;
export const clampElo = (r) => Math.max(MAIA_MIN, Math.min(MAIA_MAX, Math.round(r / 10) * 10));
const FLAG = 'bt.maia.ok';

class Maia {
  constructor() { this.w = null; this.seq = 0; this.pending = new Map(); this.ready = false; this.loading = null; }
  worker() {
    if (this.w) return this.w;
    this.w = new Worker('maia-worker.js');
    this.w.onmessage = (e) => {
      const p = this.pending.get(e.data.id);
      if (!p) return;
      if (e.data.progress) { p.onProgress?.(...e.data.progress); return; }
      this.pending.delete(e.data.id);
      if (e.data.error) p.rej(new Error(e.data.error)); else p.res(e.data);
    };
    this.w.onerror = (e) => {
      for (const p of this.pending.values()) p.rej(new Error(e.message || 'Maia could not start'));
      this.pending.clear(); this.w = null; this.loading = null;
    };
    return this.w;
  }
  call(msg, onProgress) {
    return new Promise((res, rej) => {
      const id = ++this.seq;
      this.pending.set(id, { res, rej, onProgress });
      try { this.worker().postMessage({ id, ...msg }); } catch (e) { this.pending.delete(id); rej(e); }
    });
  }
  /** Was Maia downloaded before (so loading it costs nothing)? */
  get downloaded() { try { return this.ready || localStorage.getItem(FLAG) === '1'; } catch { return this.ready; } }
  load(onProgress) {
    if (this.ready) return Promise.resolve();
    if (!wasmSimd()) return Promise.reject(new Error(TOO_OLD));
    if (!this.loading) {
      this.loading = this.call({ type: 'load' }, onProgress).then(() => {
        this.ready = true;
        try { localStorage.setItem(FLAG, '1'); } catch { /* private mode */ }
      });
      this.loading.catch(() => { this.loading = null; });
    }
    return this.loading;
  }
  /** Policy {uci → p} and win/draw/loss for the side to move. */
  async predict(input) {
    await this.load();
    const r = await this.call({ type: 'predict', input });
    return { moves: new Map(r.moves), wdl: r.wdl };
  }
  /** A move the way a player of rating `elo` would choose it: sampled from Maia's policy
   *  (moves below 1% are dropped as noise). history = UCI moves played since baseFen. */
  async pick({ fen, baseFen, history = [], elo, oppElo }) {
    const r = await this.predict({ fen, baseFen, priorMoves: history, selfElo: clampElo(elo), oppoElo: clampElo(oppElo ?? elo) });
    let items = [...r.moves].filter(([, p]) => p >= 0.01);
    if (!items.length) items = [...r.moves];
    const sum = items.reduce((s, [, p]) => s + p, 0);
    let x = Math.random() * sum, uci = items[0][0];
    for (const [u, p] of items) { x -= p; if (x <= 0) { uci = u; break; } }
    return { uci, wdl: r.wdl, prob: r.moves.get(uci), top: Math.max(...r.moves.values()) };
  }
}
export const maia = new Maia();
export const uciOf = (m) => m.from + m.to + (m.promotion || '');
