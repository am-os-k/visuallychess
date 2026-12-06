// Build the sync function for Scaleway: one file, handler.js (CommonJS, handler "handler.handle"),
// zipped as sync/dist/visuallychess-sync.zip for "Upload a ZIP" in the Scaleway console.
//   node sync/build.mjs
import * as esbuild from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';

rmSync('sync/dist', { recursive: true, force: true });
mkdirSync('sync/dist', { recursive: true });
await esbuild.build({ entryPoints: ['sync/handler.js'], bundle: true, platform: 'node', format: 'cjs', target: 'node20',
  outfile: 'sync/dist/handler.js', legalComments: 'eof', banner: { js: '// visuallychess sync function (built from sync/handler.js; GPL-3.0-or-later)' } });
// package.json: the file is CommonJS, whatever the folder around it says
writeFileSync('sync/dist/package.json', JSON.stringify({ name: 'visuallychess-sync', private: true, type: 'commonjs' }, null, 2) + '\n');
execFileSync('zip', ['-j', '-X', 'sync/dist/visuallychess-sync.zip', 'sync/dist/handler.js', 'sync/dist/package.json'], { stdio: 'ignore' });
console.log('built sync/dist/handler.js and sync/dist/visuallychess-sync.zip (handler: handler.handle)');
