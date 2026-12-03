// Make the claude.ai preview copy of the built app in ../preview (run after build.mjs):
//   node make_preview.mjs
// The preview host differs from a normal web server in two ways:
//  - pages run under its own content security policy, so the app's CSP meta tag is left out;
//  - it serves only some file types (not .onnx, .bin, .dat …; .wasm yes), so the Maia model is
//    published as maia3-5m-q8.onnx.wasm (same bytes; the worker fetches it as plain data, it is
//    never compiled) and maia-worker.js is pointed at that name.
// Publish every file in ../preview to the artifact (the puzzle file only when it changed).
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';

const OUT = '../preview';
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
for (const f of readdirSync('dist')) {
  if (f === 'icon.svg' || f === 'puzzles.json' || f === 'puzzles-9f42524024.json') continue;   // unused there
  if (f.endsWith('.onnx')) { copyFileSync(`dist/${f}`, `${OUT}/${f}.wasm`); continue; }
  copyFileSync(`dist/${f}`, `${OUT}/${f}`);
}
const html = readFileSync(`${OUT}/index.html`, 'utf8').replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\n?/, '');
writeFileSync(`${OUT}/index.html`, html);
const worker = readFileSync(`${OUT}/maia-worker.js`, 'utf8');
if (!worker.includes('maia3-5m-q8.onnx')) throw new Error('model name not found in maia-worker.js');
writeFileSync(`${OUT}/maia-worker.js`, worker.replaceAll('maia3-5m-q8.onnx', 'maia3-5m-q8.onnx.wasm'));
console.log(`preview copy in ${OUT}:`, readdirSync(OUT).join(' '));
