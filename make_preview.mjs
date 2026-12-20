// Make the claude.ai preview copy of the built app in ../preview (run after build.mjs):
//   node make_preview.mjs
// The preview host differs from a normal web server in two ways:
//  - pages run under its own content security policy, so the app's CSP meta tag is left out;
//  - it serves only some file types (not .onnx, .bin, .dat …; .wasm yes), so the Maia model is
//    published as maia3-5m-q8.onnx.wasm (same bytes; the worker fetches it as plain data, it is
//    never compiled) and maia-worker.js is pointed at that name.
// Publish every file in ../preview to the artifact, puzzles/ included as puzzles/<name> (only the
// puzzle files that changed: their names change with their content).
import { copyFileSync, cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { LINK_FILES } from './src/links.js';

const OUT = '../preview';
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
for (const f of readdirSync('dist')) {
  if (f === 'icon.svg' || f === '_headers') continue;   // unused there
  if (LINK_FILES.includes(f.replace(/\.html$/, ''))) continue;   // the links' copies of index.html: the preview opens by #name
  if (statSync(`dist/${f}`).isDirectory()) { cpSync(`dist/${f}`, `${OUT}/${f}`, { recursive: true }); continue; }   // puzzles/
  if (f.endsWith('.onnx')) { copyFileSync(`dist/${f}`, `${OUT}/${f}.wasm`); continue; }
  copyFileSync(`dist/${f}`, `${OUT}/${f}`);
}
// the preview page also gets a short description for claude.ai's search (the live site doesn't need it)
const SEARCH = 'A chess training web app for visualisation and blindfold play. You solve Lichess puzzles after picturing the moves before them, '
  + 'race through puzzle storms and streaks where the pieces vanish after your first move, play blindfold games against a human-like engine '
  + 'and do short board drills. It looks like a Lichess-style board beside a side panel; similar to blindfold chess trainers and puzzle rush.';
const html = readFileSync(`${OUT}/index.html`, 'utf8').replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\n?/, '')
  .replace(/(<title>[^<]*<\/title>)/, `$1\n<meta name="claude:search" content="${SEARCH}">`);
writeFileSync(`${OUT}/index.html`, html);
// only the name of the copy on this host: the CDN address (".../maia3-5m-q8.onnx") stays as it is
const worker = readFileSync(`${OUT}/maia-worker.js`, 'utf8');
if (!worker.includes('"maia3-5m-q8.onnx"')) throw new Error('model name not found in maia-worker.js');
writeFileSync(`${OUT}/maia-worker.js`, worker.replaceAll('"maia3-5m-q8.onnx"', '"maia3-5m-q8.onnx.wasm"'));
console.log(`preview copy in ${OUT}:`, readdirSync(OUT).join(' '), '| puzzles/:', readdirSync(`${OUT}/puzzles`).join(' '));
