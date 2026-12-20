// The whole test suite in one command, as run before every push (and by GitHub on every push:
// .github/workflows/tests.yml). Tests the built app in dist/, so build first (`node build.mjs`).
//   node run-tests.mjs                 every test (about 12-15 minutes)
//   node run-tests.mjs test-memo.mjs   only these
//   npm test                           the same as the first line
// It serves dist/ on :8765 (as the browser tests expect; some tests serve it themselves on other
// ports), runs the files one after another, and runs a failed file once more: a file that passes the
// second time counts as passed but is named as "flaky" at the end. Each file's output goes to
// test-logs/<file>.log. Exit code 1 when a file fails twice.
//
// Left out: test-sync.mjs and test-sync-upgrade.mjs (they need a build with VC_SYNC_URL set to a
// local fake function, see README "Sync between devices"), test-mini.mjs (parked), and the older
// screenshot scripts test.mjs … test20.mjs except test13 and test15 (they pass when they print
// "errors: []"). Chrome is /usr/bin/google-chrome; the screenshots some tests save go to /home/claude/shots.
import { spawn } from 'node:child_process';
import { get } from 'node:http';
import { mkdirSync, readdirSync, writeFileSync, existsSync } from 'node:fs';

const LEAVE_OUT = new Set(['test-sync.mjs', 'test-sync-upgrade.mjs', 'test-mini.mjs']);
const SCREENSHOT_SCRIPTS = new Set(['test13.mjs', 'test15.mjs']);   // no exit code: "errors: []" = passed
const TIMEOUT_MS = 8 * 60e3;   // per file

const args = process.argv.slice(2);
const all = readdirSync('.').filter((f) => /^test-.+\.mjs$/.test(f) && !LEAVE_OUT.has(f)).sort().concat([...SCREENSHOT_SCRIPTS]);
const files = args.length ? args : all;
if (!existsSync('dist/index.html')) { console.log('No dist/: build first (node build.mjs)'); process.exit(1); }
mkdirSync('test-logs', { recursive: true });
try { mkdirSync('/home/claude/shots', { recursive: true }); } catch { /* the workflow makes it */ }

// dist/ on :8765 (python's server, as the tests were written against it), which like statichost and
// GitHub Pages answers /install with install.html (the links to one page, src/links.js)
const SERVE = `import http.server, os, functools
class H(http.server.SimpleHTTPRequestHandler):
    def translate_path(self, path):
        p = super().translate_path(path)
        return p + '.html' if not os.path.exists(p) and os.path.isfile(p + '.html') else p
http.server.ThreadingHTTPServer(('127.0.0.1', 8765), functools.partial(H, directory='dist')).serve_forever()`;
const server = spawn('python3', ['-c', SERVE], { stdio: 'ignore' });
const stop = () => { try { server.kill(); } catch { /* gone */ } };
process.on('exit', stop);
process.on('SIGINT', () => { stop(); process.exit(130); });
const up = () => new Promise((resolve) => {
  const req = get('http://127.0.0.1:8765/index.html', (res) => { res.resume(); resolve(res.statusCode === 200); });
  req.on('error', () => resolve(false));
});
for (let i = 0; i < 50 && !(await up()); i++) await new Promise((r) => setTimeout(r, 200));

function run(file) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    let out = '';
    const p = spawn(process.execPath, [file], { stdio: ['ignore', 'pipe', 'pipe'] });
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => { out += `\n[run-tests] stopped after ${TIMEOUT_MS / 60e3} minutes\n`; p.kill('SIGKILL'); }, TIMEOUT_MS);
    p.on('close', (code) => {
      clearTimeout(timer);
      let ok = code === 0;
      if (SCREENSHOT_SCRIPTS.has(file)) {
        const lines = out.match(/^errors:.*$/gm) || [];
        ok = ok && lines.length > 0 && lines.every((l) => l.trim() === 'errors: []');
      }
      const fails = (out.match(/^FAIL .*/gm) || []).slice(0, 8);
      resolve({ ok, out, secs: Math.round((Date.now() - t0) / 1000), fails });
    });
  });
}

const results = [];
const started = Date.now();
for (const file of files) {
  let r = await run(file);
  let flaky = false;
  if (!r.ok) {
    console.log(`… ${file} failed (${r.secs} s), running it once more`);
    writeFileSync(`test-logs/${file}.first.log`, r.out);
    const again = await run(file);
    flaky = again.ok;
    r = again.ok ? { ...again, firstFails: r.fails } : again;
  }
  writeFileSync(`test-logs/${file}.log`, r.out);
  results.push({ file, ...r, flaky });
  console.log(`${r.ok ? (flaky ? 'FLAKY' : 'ok   ') : 'FAIL '} ${file} (${r.secs} s)`);
  if (!r.ok) for (const f of r.fails.length ? r.fails : r.out.trim().split('\n').slice(-6)) console.log(`        ${f}`);
}
stop();

const failed = results.filter((r) => !r.ok), flaky = results.filter((r) => r.flaky);
const mins = ((Date.now() - started) / 60e3).toFixed(1);
console.log(`\n${results.length - failed.length} of ${results.length} test files passed in ${mins} min${flaky.length ? `; flaky (passed the second time): ${flaky.map((r) => r.file).join(', ')}` : ''}`);
if (failed.length) console.log(`FAILED: ${failed.map((r) => r.file).join(', ')} (output in test-logs/)`);
// a summary for GitHub's run page
if (process.env.GITHUB_STEP_SUMMARY) {
  const rows = results.map((r) => `| ${r.ok ? (r.flaky ? '⚠️ flaky' : '✅') : '❌'} | ${r.file} | ${r.secs} s |`).join('\n');
  writeFileSync(process.env.GITHUB_STEP_SUMMARY, `### ${results.length - failed.length} of ${results.length} test files passed (${mins} min)\n\n| | file | time |\n|---|---|---|\n${rows}\n`, { flag: 'a' });
}
process.exit(failed.length ? 1 : 0);
