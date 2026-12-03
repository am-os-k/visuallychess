// Maia-3 (CSSLab, University of Toronto; AGPL-3.0) in a Web Worker, via maia3-js (MIT) and
// ONNX Runtime Web (MIT, WebAssembly only). The model is the 5M-parameter network with its
// weight matrices stored as int8 (tools/quantize_maia.py); top move agrees 99.6% with float32.
// Everything runs on the device; the files come from the app's own host and are cached offline.
import * as ort from 'onnxruntime-web';
import { Maia3 } from 'maia3-js/web';

const MODEL = 'maia3-5m-q8.onnx';
const WASM = __ORT_WASM__;   // versioned name, so an ONNX Runtime update is fetched afresh
let maia = null, loading = null;

async function fetchBytes(url, onBytes) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  if (!res.body || !res.body.getReader) { const b = new Uint8Array(await res.arrayBuffer()); onBytes(b.length); return b; }
  const reader = res.body.getReader(), parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); n += value.length; onBytes(value.length);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

function load(progress) {
  if (maia) return Promise.resolve();
  if (!loading) {
    loading = (async () => {
      const base = new URL('./', self.location.href).href;
      const total = 14848852 + 7223747;   // approximate, for the progress bar
      let got = 0;
      const tick = (k) => { got += k; progress(Math.min(got, total), total); };
      const [wasm, model] = await Promise.all([fetchBytes(base + WASM, tick), fetchBytes(base + MODEL, tick)]);
      ort.env.wasm.wasmBinary = wasm;      // maia3-js imports this same ORT module
      ort.env.wasm.numThreads = 1;         // threads would need cross-origin isolation headers
      ort.env.wasm.proxy = false;
      const m = new Maia3({ variant: '5m', modelBytes: model.buffer, topK: 0, numThreads: 1 });
      await m.load();
      maia = m;
    })();
    loading.catch(() => { loading = null; });
  }
  return loading;
}

self.onmessage = async (e) => {
  const { id, type } = e.data;
  try {
    if (type === 'load') {
      await load((l, t) => self.postMessage({ id, progress: [l, t] }));
      self.postMessage({ id, ok: true });
    } else if (type === 'predict') {
      await load(() => {});
      const r = await maia.predict({ ...e.data.input, topK: 0 });
      self.postMessage({ id, ok: true, moves: [...r.moves], wdl: r.wdl });
    }
  } catch (err) {
    self.postMessage({ id, error: String((err && err.message) || err) });
  }
};
