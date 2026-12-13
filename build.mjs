// Bundle the app into dist/: index.html, app.js, app.css, sw.js, manifest, icons, engine,
// opening names and the puzzle file (named puzzles-<hash>.json so caches know when it changed).
//   node build.mjs [path/to/puzzles-app.json]
import * as esbuild from 'esbuild';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { FEATURES } from './src/features.js';
import { SYNC_URL } from './src/sync-config.js';
const puzzles = process.argv[2] || '../blind-tactics/work/puzzles-app.json';
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });
const data = readFileSync(puzzles);
const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const puzzleFile = `puzzles-${createHash('sha1').update(data).digest('hex').slice(0, 10)}.json`;
const syncUrl = process.env.VC_SYNC_URL ?? SYNC_URL;   // sync function (src/sync-config.js)
writeFileSync(`dist/${puzzleFile}`, data);
await esbuild.build({ entryPoints: ['src/main.js'], bundle: true, minify: true, format: 'iife',
  target: 'es2020', outfile: 'dist/app.js', legalComments: 'eof',
  define: { __PUZZLE_FILE__: JSON.stringify(puzzleFile), __BUILD__: JSON.stringify(stamp), __SYNC_URL__: JSON.stringify(syncUrl) } });
const ortWasm = `ort-wasm-simd-${JSON.parse(readFileSync('node_modules/onnxruntime-web/package.json', 'utf8')).version}.wasm`;
// Maia-3 runs in its own worker with the WebAssembly-only ONNX Runtime (no WebGPU build).
await esbuild.build({ entryPoints: ['src/maia-worker.js'], bundle: true, minify: true, format: 'iife',
  target: 'es2020', outfile: 'dist/maia-worker.js', legalComments: 'eof', logLevel: 'error',
  alias: { 'onnxruntime-web': 'onnxruntime-web/wasm' }, define: { __ORT_WASM__: JSON.stringify(ortWasm) } });
copyFileSync('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm', `dist/${ortWasm}`);
// lichess-login.html, where Lichess sends you back after "Log in with Lichess" (src/lichess.js)
await esbuild.build({ entryPoints: ['src/login-page.js'], bundle: true, minify: true, format: 'iife',
  target: 'es2020', outfile: 'dist/lichess-login.js', legalComments: 'eof' });
copyFileSync('lichess-login.html', 'dist/lichess-login.html');
// CSS for the same browsers as the code (es2020: Safari 14, Chrome 80, Firefox 78 and newer), so the
// minifier writes e.g. top/right/bottom/left rather than inset and adds the prefixes they need.
await esbuild.build({ entryPoints: ['src/app.css'], bundle: true, minify: true, outfile: 'dist/app.css',
  target: ['safari14', 'chrome80', 'firefox78', 'edge80'] });
// Parked features (src/features.js): their data files stay out of dist/ and out of the offline
// cache, and the hosts they would contact stay out of the Content-Security-Policy.
const skip = new Set(FEATURES.miniatures ? [] : ['games.json']);
const extraShell = FEATURES.miniatures ? ['games.json'] : [];
writeFileSync('dist/sw.js', readFileSync('src/sw.js', 'utf8').replace('__BUILD__', stamp).replace('__PUZZLES__', puzzleFile).replace('__ORT_WASM__', ortWasm)
  .replace('/*EXTRA_SHELL*/[]', JSON.stringify(extraShell)));
let html = readFileSync('index.html', 'utf8');
// lichess.org stays while the Lichess login exists (also when it is only on for testing)
const dropHosts = [...(FEATURES.gameImport ? [] : ['api\\.chess\\.com']), ...(FEATURES.gameImport || FEATURES.lichessLogin || FEATURES.miniatures ? [] : ['lichess\\.org'])];
if (dropHosts.length) {
  const re = new RegExp(` https://(${dropHosts.join('|')})(?=[ ;"]|$)`, 'g');
  html = html.replace(/(<meta http-equiv="Content-Security-Policy" content="[^"]*connect-src [^;"]*)/, (m) => m.replace(re, ''));
}
if (syncUrl) html = html.replace(/(<meta http-equiv="Content-Security-Policy" content="[^"]*connect-src [^;"]*)/, (m) => `${m} ${new URL(syncUrl).origin}`);
writeFileSync('dist/index.html', html);
for (const f of readdirSync('public')) if (!skip.has(f)) copyFileSync(`public/${f}`, `dist/${f}`);
// Response headers for statichost.eu (https://www.statichost.eu/docs/custom-headers/): a path, then
// its headers indented. Puzzle files are named by their content, so a name never gets other content:
// browsers may keep them for a year without asking the server again. That helps where the offline
// copy (sw.js) doesn't run, such as the browsers inside other apps. Stockfish and Maia are left out:
// their names would stay the same if their files were ever swapped. (No comments in the file itself.)
writeFileSync('dist/_headers', '/puzzles-*\n    Cache-Control: public, max-age=31536000, immutable\n');
const off = Object.keys(FEATURES).filter((k) => !FEATURES[k]);
const test = Object.keys(FEATURES).filter((k) => FEATURES[k] === 'test');
console.log(`built dist/ (${stamp}) with ${puzzles} -> ${puzzleFile}${off.length ? `; parked: ${off.join(', ')}` : ''}${test.length ? `; test only: ${test.join(', ')}` : ''}; sync: ${syncUrl || 'not set up'}`);
