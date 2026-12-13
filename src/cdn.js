// Where the engines' big files come from: Maia (ONNX Runtime 14.8 MB + model 7.2 MB) and Stockfish (1.8 MB).
// jsDelivr (https://www.jsdelivr.com), the free CDN for open-source projects, serves them, so they don't
// count against the app's own host. The app checks each file's sha256 (taken from the app's own copy at
// build time) and takes the copy in dist/ when the CDN fails, stalls or sends anything else
// (src/cdnfetch.js); sw.js keeps them for offline use like the app's own files. Set CDN_ON to false to
// use only the app's own host.
export const CDN_ON = true;

// ONNX Runtime: the official npm package, at the version build.mjs bundles. Its .wasm is byte-identical
// to the one build.mjs copies into dist/. (jsDelivr serves npm packages up to 150 MB: this one is 144 MB
// unpacked; if a later version is refused, the app simply uses its own copy.)
export const ortCdnUrl = (version) => `https://cdn.jsdelivr.net/npm/onnxruntime-web@${version}/dist/ort-wasm-simd-threaded.wasm`;

// The Maia model (our own int8 copy, tools/quantize_maia.py) and Stockfish (jsDelivr refuses the 205 MB
// stockfish npm package) come from this repository's side branch maia-cdn, which holds only these files
// and never goes live, at a fixed commit, so a file can never change under the app. When the file in
// public/ changes: add the new file to that branch under a new name, then put the commit, the name and
// its sha256 here (build.mjs leaves the CDN out for that file and says so while they don't match).
const SIDE = 'https://cdn.jsdelivr.net/gh/am-os-k/visuallychess@833d8b99bc08cbbbe22f483389997da75f3c1d9d/';
export const MODEL_CDN = { url: SIDE + 'maia3-5m-q8.onnx', sha256: '40f9d609cdde5677d49e1ae64a86dffe8cb6eb71b9ea5c6ce59b83b41c01c7b6' };
export const STOCKFISH_CDN = { url: SIDE + 'stockfish-19-lite-single.wasm', sha256: 'ee4f115bdb2d32cadf96cada104a05b5ec257d7ad6f57582190b49bc71f096de' };
