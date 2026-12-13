// Maia-3 (CSSLab, University of Toronto; AGPL-3.0) in a Web Worker, via maia3-js (MIT) and
// ONNX Runtime Web (MIT, WebAssembly only). The model is the 5M-parameter network with its
// weight matrices stored as int8 (tools/quantize_maia.py); top move agrees 99.6% with float32.
// Everything runs on the device. The two files come from jsDelivr, the open-source CDN, when its copy
// has the right sha256, otherwise from the app's own host (src/cdn.js); both are cached offline.
import * as ort from 'onnxruntime-web';
import { Maia3 } from 'maia3-js/web';
import { fetchBytes, fromCdn } from './cdnfetch.js';

// [runtime .wasm, model]: { name (the copy on this host), cdn (address or ''), sha256, bytes } (build.mjs)
const FILES = __MAIA_FILES__;
let maia = null, loading = null;

// The CDN's copy when it arrives and has the right sha256, otherwise the copy on this host.
const getFile = async (f, base, tick) => (await fromCdn(f, tick)) || fetchBytes(base + f.name, tick);

function load(progress) {
  if (maia) return Promise.resolve();
  if (!loading) {
    loading = (async () => {
      const base = new URL('./', self.location.href).href;
      const total = FILES.reduce((s, f) => s + f.bytes, 0);   // for the progress bar
      let got = 0;
      const tick = (k) => { got += k; progress(Math.max(0, Math.min(got, total)), total); };
      const [wasm, model] = await Promise.all(FILES.map((f) => getFile(f, base, tick)));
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
