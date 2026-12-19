// CHANGELOG.md → the app's version number and its "What's new" list (Settings → Version).
//   node tools/changelog.mjs            show the version and the lines that build.mjs puts in the app
//   node tools/changelog.mjs check      check the file's format (exit 1 on a mistake)
//   node tools/changelog.mjs next       the lines under "## Next": what the beta has that live doesn't yet
//   node tools/changelog.mjs release    turn "## Next" into today's version (UTC): the release commit on beta
// build.mjs imports readChangelog(); the GitHub workflow uses `version` to tag each live version.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const FILE = fileURLToPath(new URL('../CHANGELOG.md', import.meta.url));
const VERSION = /^\d{4}\.\d{2}\.\d{2}(\.\d+)?$/;

/** { next: [lines], versions: [{ v, items }] } newest first, and the mistakes found */
export function parseChangelog(text) {
  const out = { next: [], versions: [] }, problems = [];
  let cur = null;
  const body = text.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ''));   // keep line numbers
  body.split('\n').forEach((raw, i) => {
    const line = raw.trimEnd();
    const h = /^## +(.+)$/.exec(line);
    if (h) {
      const name = h[1].trim();
      if (/^next$/i.test(name)) {
        if (out.versions.length || cur === out.next) problems.push(`line ${i + 1}: "## Next" must be the first section, and only once`);
        cur = out.next;
      } else if (VERSION.test(name)) {
        if (out.versions.some((x) => x.v === name)) problems.push(`line ${i + 1}: version ${name} twice`);
        const prev = out.versions[out.versions.length - 1];
        if (prev && compareVersions(name, prev.v) >= 0) problems.push(`line ${i + 1}: ${name} must be older than ${prev.v} above it`);
        const v = { v: name, items: [] };
        out.versions.push(v); cur = v.items;
      } else problems.push(`line ${i + 1}: "## ${name}" is neither "## Next" nor a version like 2026.12.17`);
      return;
    }
    const item = /^[-*] +(.+)$/.exec(line);
    if (item) {
      if (!cur) problems.push(`line ${i + 1}: a change before the first "## " heading`);
      else cur.push(item[1].trim());
      return;
    }
    if (line && !/^# /.test(line)) {
      // a line that continues the change above it
      if (cur?.length && /^\s+\S/.test(raw)) cur[cur.length - 1] += ` ${line.trim()}`;
      else problems.push(`line ${i + 1}: not a change ("- ...") or a heading`);
    }
  });
  if (!out.versions.length) problems.push('no version yet ("## 2026.12.17")');
  for (const v of out.versions) if (!v.items.length) problems.push(`version ${v.v} lists no changes`);
  return { ...out, problems };
}

/** -1, 0 or 1, like a sort: 2026.12.17 < 2026.12.17.2 < 2026.12.18 */
export function compareVersions(a, b) {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 1) - (pb[i] ?? 1);
    if (d) return Math.sign(d);
  }
  return 0;
}

/** What build.mjs puts in the app: the version, the latest versions' changes and (for the beta) "Next" */
export function readChangelog(file = FILE, keep = 12) {
  const c = parseChangelog(readFileSync(file, 'utf8'));
  if (c.problems.length) throw new Error(`CHANGELOG.md:\n  ${c.problems.join('\n  ')}`);
  return { version: c.versions[0].v, next: c.next, versions: c.versions.slice(0, keep) };
}

/** "## Next" → today's version (a second release today: .2, .3 …) */
export function release(text, today = new Date()) {
  const c = parseChangelog(text);
  if (!c.next.length) throw new Error('nothing under "## Next" to release');
  const day = today.toISOString().slice(0, 10).replace(/-/g, '.');
  const taken = c.versions.filter((x) => x.v === day || x.v.startsWith(`${day}.`)).length;
  const v = taken ? `${day}.${taken + 1}` : day;
  return { text: text.replace(/^## +next *$/im, `## ${v}`), version: v };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const cmd = process.argv[2] || 'show';
  const text = readFileSync(FILE, 'utf8');
  if (cmd === 'check') {
    const { problems } = parseChangelog(text);
    if (problems.length) { console.log(`CHANGELOG.md:\n  ${problems.join('\n  ')}`); process.exit(1); }
    console.log('CHANGELOG.md is fine');
  } else if (cmd === 'version') {
    console.log(readChangelog().version);
  } else if (cmd === 'release') {
    const r = release(text);
    writeFileSync(FILE, r.text);
    console.log(`CHANGELOG.md: "## Next" is now version ${r.version}`);
  } else if (cmd === 'next') {
    // what is on the beta and not live yet (the release card)
    const c = parseChangelog(text);
    console.log(c.next.length ? c.next.map((x) => `- ${x}`).join('\n') : 'nothing under "## Next"');
  } else if (cmd === 'notes') {
    // the changes of one version as Markdown (the GitHub release text)
    const v = process.argv[3] || readChangelog().version;
    const hit = parseChangelog(text).versions.find((x) => x.v === v);
    if (!hit) { console.log(`no version ${v}`); process.exit(1); }
    console.log(hit.items.map((x) => `- ${x}`).join('\n'));
  } else {
    const c = readChangelog();
    console.log(`version ${c.version}; next: ${c.next.length} line(s)`);
    for (const v of c.versions.slice(0, 3)) console.log(`  ${v.v}: ${v.items.join(' | ')}`);
  }
}
