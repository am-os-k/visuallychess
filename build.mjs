// Bundle the app into dist/: index.html, app.js, app.css, sw.js, manifest, icons, engine,
// opening names and the puzzle file (named puzzles-<hash>.json so caches know when it changed).
//   node build.mjs [path/to/puzzles-app.json]
import * as esbuild from 'esbuild';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { FEATURES } from './src/features.js';
const puzzles = process.argv[2] || '../blind-tactics/work/puzzles-app.json';
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });
const data = readFileSync(puzzles);
const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const puzzleFile = `puzzles-${createHash('sha1').update(data).digest('hex').slice(0, 10)}.json`;
writeFileSync(`dist/${puzzleFile}`, data);
await esbuild.build({ entryPoints: ['src/main.js'], bundle: true, minify: true, format: 'iife',
  target: 'es2020', outfile: 'dist/app.js', legalComments: 'eof',
  define: { __PUZZLE_FILE__: JSON.stringify(puzzleFile), __BUILD__: JSON.stringify(stamp) } });
const ortWasm = `ort-wasm-simd-${JSON.parse(readFileSync('node_modules/onnxruntime-web/package.json', 'utf8')).version}.wasm`;
// Maia-3 runs in its own worker with the WebAssembly-only ONNX Runtime (no WebGPU build).
await esbuild.build({ entryPoints: ['src/maia-worker.js'], bundle: true, minify: true, format: 'iife',
  target: 'es2020', outfile: 'dist/maia-worker.js', legalComments: 'eof', logLevel: 'error',
  alias: { 'onnxruntime-web': 'onnxruntime-web/wasm' }, define: { __ORT_WASM__: JSON.stringify(ortWasm) } });
copyFileSync('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm', `dist/${ortWasm}`);
await esbuild.build({ entryPoints: ['src/app.css'], bundle: true, minify: true, outfile: 'dist/app.css' });
// Parked features (src/features.js): their data files stay out of dist/ and out of the offline
// cache, and the hosts they would contact stay out of the Content-Security-Policy.
const skip = new Set(FEATURES.miniatures ? [] : ['games.json']);
const extraShell = FEATURES.miniatures ? ['games.json'] : [];
writeFileSync('dist/sw.js', readFileSync('src/sw.js', 'utf8').replace('__BUILD__', stamp).replace('__PUZZLES__', puzzleFile).replace('__ORT_WASM__', ortWasm)
  .replace('/*EXTRA_SHELL*/[]', JSON.stringify(extraShell)));
let html = readFileSync('index.html', 'utf8');
if (!FEATURES.gameImport) {
  html = html.replace(/(<meta http-equiv="Content-Security-Policy" content="[^"]*connect-src [^;"]*)/, (m) => m.replace(/ https:\/\/(lichess\.org|api\.chess\.com)(?=[ ;"]|$)/g, ''));
}
writeFileSync('dist/index.html', html);
for (const f of readdirSync('public')) if (!skip.has(f)) copyFileSync(`public/${f}`, `dist/${f}`);
const off = Object.keys(FEATURES).filter((k) => !FEATURES[k]);
console.log(`built dist/ (${stamp}) with ${puzzles} -> ${puzzleFile}${off.length ? `; parked: ${off.join(', ')}` : ''}`);
