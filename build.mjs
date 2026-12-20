// Bundle the app into dist/: index.html, app.js, app.css, sw.js, manifest, icons, engine,
// opening names and the puzzles: dist/puzzles/ gets the starter set and pool parts of puzzles/ and an
// index (each named by a hash of its content, so caches know when one changed), and the endgame
// trainer's note for each puzzle file (tools/endgame_notes.mjs; their list goes into app.js).
//   node build.mjs                          the puzzles in puzzles/ as they are
//   node build.mjs path/to/puzzles-app.json  first adds that file's new puzzles to puzzles/ (and lists
//                                            the ones it no longer has as removed): tools/split_puzzles.mjs
//   node build.mjs puzzles-app.json blind-tactics-app.json blind-runs-app.json
//                                            the same for each file given (the blind pools' files, by
//                                            their kind field; the main file first)
import * as esbuild from 'esbuild';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { FEATURES } from './src/features.js';
import { CDN_ON, MODEL_CDN, STOCKFISH_CDN, ortCdnUrl } from './src/cdn.js';
import { SYNC_URL } from './src/sync-config.js';
import { split, splitBlind, kindOf, listed, DIR } from './tools/split_puzzles.mjs';
import { writeNotes } from './tools/endgame_notes.mjs';
import { appEvals } from './tools/memo_evals.mjs';
import { readChangelog } from './tools/changelog.mjs';
import { LINK_FILES } from './src/links.js';
const inputs = process.argv.slice(2).filter((a) => !a.startsWith('--'));
for (const f of [...inputs.filter((x) => !kindOf(x)), ...inputs.filter((x) => kindOf(x))]) {
  if (kindOf(f)) splitBlind(f); else split(f, { fresh: process.argv.includes('--fresh') });
}
if (!existsSync(`${DIR}/manifest.json`)) throw new Error(`no ${DIR}/manifest.json: run node build.mjs path/to/puzzles-app.json once`);
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/puzzles', { recursive: true });
const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
// the version number and "What's new" (Settings → Version) from CHANGELOG.md (tools/changelog.mjs)
const changelog = readChangelog();
const manifest = JSON.parse(readFileSync(`${DIR}/manifest.json`, 'utf8'));
for (const f of listed(manifest)) copyFileSync(`${DIR}/${f}`, `dist/puzzles/${f}`);
// the endgame trainer's notes: Stockfish's reply and evaluation for the endgame puzzles of each file
const egNotes = writeNotes(listed(manifest), DIR, 'dist/puzzles');
const puzzleFiles = listed(manifest).concat(Object.values(egNotes));   // (notes: kept like puzzle files)
// the index: what the app needs to know of the parts (src/puzzlestore.js)
const index = JSON.stringify({ v: manifest.v, rare: manifest.rare, removed: manifest.removed, starter: manifest.starter, pools: manifest.pools });
const indexFile = `puzzles/index-${createHash('sha1').update(index).digest('hex').slice(0, 10)}.json`;
writeFileSync(`dist/${indexFile}`, index);
const syncUrl = process.env.VC_SYNC_URL ?? SYNC_URL;   // sync function (src/sync-config.js)
const ortVersion = JSON.parse(readFileSync('node_modules/onnxruntime-web/package.json', 'utf8')).version;
const ortWasm = `ort-wasm-simd-${ortVersion}.wasm`;
// The engines' big files: on jsDelivr and on this host, with the sha256 the app checks (src/cdn.js).
// A file in public/ that isn't the one on the CDN comes from this host only.
const sha256 = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');
const cdnFile = (name, src, cdn) => {
  const sha = sha256(src);
  if (CDN_ON && cdn.sha256 && cdn.sha256 !== sha) console.log(`NOTE: ${src} isn't the file on the CDN (src/cdn.js): it comes from this host only`);
  return { name, cdn: CDN_ON && (!cdn.sha256 || cdn.sha256 === sha) ? cdn.url : '', sha256: sha, bytes: statSync(src).size };
};
const maiaFiles = [
  cdnFile(ortWasm, 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm', { url: ortCdnUrl(ortVersion) }),
  cdnFile('maia3-5m-q8.onnx', 'public/maia3-5m-q8.onnx', MODEL_CDN),
];
const stockfish = cdnFile('stockfish-19-lite-single.wasm', 'public/stockfish-19-lite-single.wasm', STOCKFISH_CDN);
// sw.js: CDN address -> [the same file on this host, its sha256]
const cdnMap = Object.fromEntries([...maiaFiles, stockfish].filter((f) => f.cdn).map((f) => [f.cdn, [f.name, f.sha256]]));
// Memorisation: Stockfish's evaluations of the built-in games' positions (tools/memo_evals.mjs)
const memoEvals = FEATURES.miniatures ? appEvals() : { file: '', have: 0, missing: 0 };
if (memoEvals.file) writeFileSync(`dist/${memoEvals.file}`, memoEvals.text);
await esbuild.build({ entryPoints: ['src/main.js'], bundle: true, minify: true, format: 'iife',
  target: 'es2020', outfile: 'dist/app.js', legalComments: 'eof',
  define: { __PUZZLE_INDEX__: JSON.stringify(indexFile), __EG_NOTES__: JSON.stringify(egNotes), __BUILD__: JSON.stringify(stamp), __SYNC_URL__: JSON.stringify(syncUrl),
    __MEMO_EVALS__: JSON.stringify(memoEvals.file),
    __VERSION__: JSON.stringify(changelog.version), __CHANGES__: JSON.stringify({ next: changelog.next, versions: changelog.versions }),
    __STOCKFISH_CDN__: JSON.stringify(stockfish.cdn ? { cdn: stockfish.cdn, sha256: stockfish.sha256 } : null) } });
// Maia-3 runs in its own worker with the WebAssembly-only ONNX Runtime (no WebGPU build).
await esbuild.build({ entryPoints: ['src/maia-worker.js'], bundle: true, minify: true, format: 'iife',
  target: 'es2020', outfile: 'dist/maia-worker.js', legalComments: 'eof', logLevel: 'error',
  alias: { 'onnxruntime-web': 'onnxruntime-web/wasm' }, define: { __MAIA_FILES__: JSON.stringify(maiaFiles) } });
copyFileSync('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm', `dist/${ortWasm}`);
// Stockfish runs in a small worker that gets its .wasm (CDN or this host) and then loads stockfish.js
await esbuild.build({ entryPoints: ['src/stockfish-boot.js'], bundle: true, minify: true, format: 'iife',
  target: 'es2020', outfile: 'dist/stockfish-boot.js', legalComments: 'eof',
  define: { __STOCKFISH_CDN__: JSON.stringify(stockfish.cdn ? { cdn: stockfish.cdn, sha256: stockfish.sha256 } : null) } });
// redirect.js: first thing in <head>, sends other names of the app (www, .com, typos) and an empty old
// address to visuallychess.org (src/address.js)
await esbuild.build({ entryPoints: ['src/redirect.js'], bundle: true, minify: true, format: 'iife',
  target: 'es2020', outfile: 'dist/redirect.js', legalComments: 'eof' });
// lichess-login.html, where Lichess sends you back after "Log in with Lichess" (src/lichess.js)
await esbuild.build({ entryPoints: ['src/login-page.js'], bundle: true, minify: true, format: 'iife',
  target: 'es2020', outfile: 'dist/lichess-login.js', legalComments: 'eof' });
copyFileSync('lichess-login.html', 'dist/lichess-login.html');
// statistics.html, the private usage page at <site>/statistics (src/stats-page.js; not linked from the app, not in
// the offline copy). It was stats.html until the links (src/links.js) gave /stats to the app's Stats page.
await esbuild.build({ entryPoints: ['src/stats-page.js'], bundle: true, minify: true, format: 'iife',
  target: 'es2020', outfile: 'dist/stats.js', legalComments: 'eof', define: { __SYNC_URL__: JSON.stringify(syncUrl) } });
writeFileSync('dist/statistics.html', readFileSync('statistics.html', 'utf8').replace(/connect-src 'self'/, `connect-src 'self'${syncUrl ? ` ${new URL(syncUrl).origin}` : ''}`));
// CSS for the same browsers as the code (es2020: Safari 14, Chrome 80, Firefox 78 and newer), so the
// minifier writes e.g. top/right/bottom/left rather than inset and adds the prefixes they need.
await esbuild.build({ entryPoints: ['src/app.css'], bundle: true, minify: true, outfile: 'dist/app.css',
  target: ['safari14', 'chrome80', 'firefox78', 'edge80'] });
// Parked features (src/features.js): their data files stay out of dist/ and out of the offline
// cache, and the hosts they would contact stay out of the Content-Security-Policy.
const skip = new Set(FEATURES.miniatures ? [] : ['games.json']);
const extraShell = FEATURES.miniatures ? ['games.json'] : [];
writeFileSync('dist/sw.js', readFileSync('src/sw.js', 'utf8').replace('__BUILD__', stamp).replace('__PUZZLE_INDEX__', indexFile)
  .replace('/*PUZZLE_FILES*/[]', JSON.stringify(puzzleFiles.map((f) => `puzzles/${f}`))).replace('__ORT_WASM__', ortWasm)
  .replace('/*EXTRA_SHELL*/[]', JSON.stringify(extraShell)).replace('/*CDN*/{}', JSON.stringify(cdnMap))
  .replace('/*MEMO_EVALS*/[]', JSON.stringify(memoEvals.file ? [memoEvals.file] : [])).replace('/*LINK_FILES*/[]', JSON.stringify(LINK_FILES)));
let html = readFileSync('index.html', 'utf8');
// lichess.org stays while the Lichess login exists (also when it is only on for testing)
const dropHosts = [...(FEATURES.gameImport ? [] : ['api\\.chess\\.com']), ...(FEATURES.gameImport || FEATURES.lichessLogin || FEATURES.miniatures ? [] : ['lichess\\.org']),
  ...(Object.keys(cdnMap).length ? [] : ['cdn\\.jsdelivr\\.net'])];
if (dropHosts.length) {
  const re = new RegExp(` https://(${dropHosts.join('|')})(?=[ ;"]|$)`, 'g');
  html = html.replace(/(<meta http-equiv="Content-Security-Policy" content="[^"]*connect-src [^;"]*)/, (m) => m.replace(re, ''));
}
if (syncUrl) html = html.replace(/(<meta http-equiv="Content-Security-Policy" content="[^"]*connect-src [^;"]*)/, (m) => `${m} ${new URL(syncUrl).origin}`);
writeFileSync('dist/index.html', html);
// Links to one page (src/links.js): visuallychess.org/install is served from install.html, a copy of
// index.html in the same folder (statichost and GitHub Pages both serve /name from name.html). Git
// keeps identical files once, so the copies cost the repository nothing.
for (const n of LINK_FILES) {
  if (existsSync(`public/${n}.html`) || ['index', 'statistics', 'lichess-login'].includes(n)) throw new Error(`link name ${n} is taken by a page of its own`);
  writeFileSync(`dist/${n}.html`, html);
}
for (const f of readdirSync('dist')) if (f.endsWith('.html') && !['index.html', 'statistics.html', 'lichess-login.html'].includes(f) && !LINK_FILES.includes(f.slice(0, -5))) rmSync(`dist/${f}`);   // a link given up
for (const f of readdirSync('public')) if (!skip.has(f)) copyFileSync(`public/${f}`, `dist/${f}`);
// Response headers for statichost.eu (https://www.statichost.eu/docs/custom-headers/): a path, then
// its headers indented. Puzzle files are named by their content, so a name never gets other content:
// browsers may keep them for a year without asking the server again. That helps where the offline
// copy (sw.js) doesn't run, such as the browsers inside other apps. Stockfish and Maia are left out:
// their names would stay the same if their files were ever swapped. (No comments in the file itself.)
writeFileSync('dist/_headers', '/puzzles/*\n    Cache-Control: public, max-age=31536000, immutable\n');   // (every file in puzzles/: parts, starters, index)
const off = Object.keys(FEATURES).filter((k) => !FEATURES[k]);
const test = Object.keys(FEATURES).filter((k) => FEATURES[k] === 'test');
console.log(`built dist/ (version ${changelog.version}${changelog.next.length ? ` + ${changelog.next.length} change(s) under Next` : ''}, ${stamp}) with ${puzzleFiles.length - Object.keys(egNotes).length} puzzle files (${indexFile}), ${Object.keys(egNotes).length} endgame notes${off.length ? `; parked: ${off.join(', ')}` : ''}${test.length ? `; test only: ${test.join(', ')}` : ''}; sync: ${syncUrl || 'not set up'}; from jsDelivr: ${Object.values(cdnMap).map(([n]) => n).join(', ') || 'nothing'}`
  + (FEATURES.miniatures ? `; memorisation evals: ${memoEvals.have} of ${memoEvals.have + memoEvals.missing} positions` : ''));
