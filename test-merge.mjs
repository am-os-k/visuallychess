// Unit tests for the progress model (merging, recalculated ratings, backup files). Plain Node:
//   node test-merge.mjs
import assert from 'node:assert/strict';
import { glicko2 } from './src/glicko2.js';
import { normaliseProgress, mergeProgress, deriveRatings, newId, countRun, readBackup, makeBackup, compare,
  NEW_RATING, MAIA_START, MAIA_RD, provisional, unionSavedLines, resultsSince, progressSince, MODEL, KNOWN } from './src/progress-model.js';

let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const clone = (x) => JSON.parse(JSON.stringify(x));
const strip = (p) => JSON.parse(JSON.stringify(p));   // compare as stored (no undefined, no identity)

// The app's own incremental updates (as in main.js rate(), play.js finish(), games.js), to check
// that replaying the log gives exactly the same ratings.
function play(p, t, puzzles = 400) {
  const id = 'P' + Math.floor(rnd() * puzzles), h = [4, 6, 8, 'o:board'][Math.floor(rnd() * 4)];
  const ok = rnd() < 0.6, pr = 1200 + Math.floor(rnd() * 1200), prd = 60 + Math.floor(rnd() * 40);
  const first = !p.attempts.some((a) => a.id === id);
  const before = p.ratings[h] || { ...NEW_RATING, hist: [] };
  let d = null;
  if (first) {
    const after = glicko2(before, { r: pr, rd: prd }, ok ? 1 : 0);
    d = Math.round(after.r) - Math.round(before.r);
    const best = provisional(after) ? before.best : Math.max(before.best ?? 0, Math.round(after.r));
    p.ratings[h] = { ...after, n: before.n + 1, w: before.w + (ok ? 1 : 0), best, hist: [...before.hist, [t, Math.round(after.r), Math.round(after.rd)]] };
  }
  p.attempts.push({ u: newId(t), id, h, ok, t, d, pr, prd, th: ['fork'] });
}
function playMaia(p, t) {
  p.maia ||= { blind: { ...MAIA_START }, board: { ...MAIA_START }, games: [] };
  const view = rnd() < 0.5 ? 'blind' : 'board', score = [0, 0.5, 1][Math.floor(rnd() * 3)], rated = rnd() < 0.85;
  const elo = 1100 + Math.floor(rnd() * 800), before = { ...p.maia[view] };
  let after = before;
  if (rated) { after = glicko2(before, { r: elo, rd: MAIA_RD }, score); p.maia[view] = after; }
  p.maia.games.push({ u: newId(t), t, color: 'white', view, elo, score, reason: 'x', plies: 40, peeks: 0, rated,
    before: Math.round(before.r), after: Math.round(after.r), pgn: '1. e4' });
}
function endgame(p, t) { p.endgames.push({ u: newId(t), key: 'pz:E' + Math.floor(rnd() * 50), mode: 'blind', ok: rnd() < 0.7, reason: 'r', t, used: 1, moves: 5 }); }
function mini(p, t, dev, id = 'G' + Math.floor(rnd() * 5)) {
  const s = p.games[id] ||= {};
  countRun(s, dev); s.last = t;
  const score = { mistakes: Math.floor(rnd() * 4), helped: Math.floor(rnd() * 2) };
  if (!s.best || score.mistakes < s.best.mistakes) s.best = score;
  if (!score.mistakes) s.mastered = true;
}
function session(p, dev, t0, n) {
  let t = t0;
  for (let i = 0; i < n; i++) {
    t += 1 + Math.floor(rnd() * 5000);
    const r = rnd();
    if (r < 0.7) play(p, t); else if (r < 0.8) playMaia(p, t); else if (r < 0.92) endgame(p, t); else mini(p, t, dev);
  }
  return p;
}

// 1) Replaying one device's log reproduces its ratings exactly.
const base = session(normaliseProgress(null), 'devA', 1_000_000, 300);
const replay = deriveRatings(normaliseProgress(clone(base)));
assert.deepEqual(strip(replay.ratings), strip(base.ratings), 'tactics ratings replay');
assert.deepEqual(strip(replay.maia.blind), strip(base.maia.blind), 'maia blind replay');
assert.deepEqual(strip(replay.maia.board), strip(base.maia.board), 'maia board replay');
assert.deepEqual(replay.attempts.map((a) => a.d), base.attempts.map((a) => a.d), 'per-attempt rating changes');
console.log('✓ replay = live ratings (', base.attempts.length, 'attempts,', base.maia.games.length, 'Maia games )');

// 2) Two devices continue from the same backup; merging is order-independent and repeatable.
const A = session(normaliseProgress(clone(base)), 'devA', 3_000_000, 150);
const B = session(normaliseProgress(clone(base)), 'devB', 3_000_500, 120);
const C = session(normaliseProgress(clone(base)), 'devC', 3_001_000, 60);
const AB = mergeProgress(clone(A), clone(B)), BA = mergeProgress(clone(B), clone(A));
assert.deepEqual(strip(AB), strip(BA), 'commutative');
assert.deepEqual(strip(mergeProgress(clone(AB), clone(A))), strip(AB), 'idempotent (merge the same backup again)');
assert.deepEqual(strip(mergeProgress(clone(AB), clone(AB))), strip(AB), 'idempotent (self)');
const AB_C = mergeProgress(clone(AB), clone(C)), A_BC = mergeProgress(clone(A), mergeProgress(clone(B), clone(C)));
assert.deepEqual(strip(AB_C), strip(A_BC), 'associative');
const nUnique = new Set([...A.attempts, ...B.attempts].map((a) => a.u)).size;
assert.equal(AB.attempts.length, nUnique, 'no duplicates, nothing lost');
assert.equal(AB.attempts.length, A.attempts.length + B.attempts.length - base.attempts.length);
// a puzzle first seen on both devices is rated only once (the earlier attempt)
const firsts = new Map();
for (const a of AB.attempts) if (a.d != null) { assert(!firsts.has(a.id), 'rated once: ' + a.id); firsts.set(a.id, a.t); }
// the merged ratings equal a fresh replay of the merged log
assert.deepEqual(strip(deriveRatings(normaliseProgress(clone(AB))).ratings), strip(AB.ratings));
const cmp = compare(A, AB);
assert.equal(cmp.added.attempts, AB.attempts.length - A.attempts.length);
assert.equal(cmp.removed.attempts, 0);
assert.equal(compare(AB, mergeProgress(clone(AB), clone(B))).changed, false, 'nothing new');
console.log('✓ merge: commutative, idempotent, associative; added', cmp.added);

// 3) Miniature run counts add up per device without double counting the shared part.
for (const id of new Set([...Object.keys(A.games), ...Object.keys(B.games)])) {
  const shared = base.games[id]?.n || 0;
  assert.equal(AB.games[id].n, (A.games[id]?.n || 0) + (B.games[id]?.n || 0) - (A.games[id] && B.games[id] ? shared : 0), 'runs ' + id);
}
console.log('✓ miniature runs counted per device');

// 3b) "Memorised" tags: the latest add/remove wins on every device, in any order; a reset keeps
// tags made after it.
{
  const X = normaliseProgress({ games: { g1: { tag: 100 }, g2: { tag: 100, untag: 300 }, g3: { tag: 500 } } });
  const Y = normaliseProgress({ games: { g1: { untag: 200 }, g2: { tag: 400 }, g4: { tag: 50, last: 60, runs: { d: 1 }, n: 1 } } });
  const XY = mergeProgress(clone(X), clone(Y)), YX = mergeProgress(clone(Y), clone(X));
  assert.deepEqual(strip(XY.games), strip(YX.games), 'tags merge in any order');
  const mine = (p, id) => (p.games[id]?.tag || 0) > (p.games[id]?.untag || 0);
  assert.deepEqual(['g1', 'g2', 'g3', 'g4'].map((id) => mine(XY, id)), [false, true, true, true]);
  assert.deepEqual(strip(mergeProgress(clone(XY), clone(XY)).games), strip(XY.games), 'idempotent');
  const reset = mergeProgress(clone(XY), normaliseProgress({ clearedAt: 450 }));
  assert.deepEqual(Object.keys(reset.games).sort(), ['g3'], 'reset keeps only later tags');
}
console.log('✓ memorised tags merge');

// 4) Results saved before format 2 (no ids): the same old data on two devices is counted once.
const old = clone(base);
for (const l of [old.attempts, old.endgames, old.maia.games]) for (const x of l) delete x.u;
for (const g of Object.values(old.games)) { delete g.runs; }
const o1 = normaliseProgress(clone(old)), o2 = normaliseProgress(clone(old));
assert.deepEqual(o1.attempts.map((a) => a.u), o2.attempts.map((a) => a.u), 'stable ids for old results');
const oo = mergeProgress(o1, o2);
assert.equal(oo.attempts.length, base.attempts.length);
assert.equal(oo.endgames.length, base.endgames.length);
assert.equal(Object.values(oo.games).reduce((s, g) => s + g.n, 0), Object.values(base.games).reduce((s, g) => s + g.n, 0));
console.log('✓ old (format 1) progress merges without duplicates');

// 5) A removed result stays removed; a reset applies to older copies.
const A2 = normaliseProgress(clone(A));
const gone = A2.endgames.pop(); A2.del.push(gone.u);
assert(!mergeProgress(clone(A2), clone(A)).endgames.some((e) => e.u === gone.u), 'tombstone wins');
const R = normaliseProgress({ clearedAt: 3_500_000 });
session(R, 'devA', 3_600_000, 20);
const RA = mergeProgress(clone(R), clone(A));
assert(RA.attempts.every((a) => a.t > 3_500_000), 'reset drops older results');
assert.equal(compare(A, RA).removed.attempts, A.attempts.filter((a) => a.t <= 3_500_000).length);
console.log('✓ removals and resets survive merging');

// 6) Backup files: round trip, format 1, junk, newer versions.
const file = JSON.stringify(makeBackup({ progress: AB, settings: { plies: 8 }, settingsAt: 5, device: { id: 'd', label: 'Mac Safari' } }));
const back = readBackup(file);
assert.deepEqual(strip(back.progress), strip(AB));
assert.equal(back.settings.plies, 8);
const v1 = readBackup(JSON.stringify({ app: 'blind-tactics', v: 1, exported: '2026-12-01T10:00:00Z', settings: {}, progress: old }));
assert.equal(v1.format, 1); assert.equal(v1.progress.attempts.length, base.attempts.length);
assert.throws(() => readBackup('hello'), /isn't a backup/);
assert.throws(() => readBackup('{"app":"other","progress":{}}'), /isn't a backup/);
assert.throws(() => readBackup('{"app":"blind-tactics","format":3,"progress":{}}'), /newer version/);
assert.equal(readBackup(JSON.stringify({ app: 'visuallychess', format: 2, progress: {} })).format, 2, 'new app id');
assert.equal(normaliseProgress({ attempts: [null, 5, { t: 'x' }, { t: 1, id: 'a' }] }).attempts.length, 1, 'damaged entries skipped');
assert.equal(unionSavedLines([{ name: 'x', moves: ['e4'] }], [{ name: 'x', moves: ['e4'] }, { name: 'y', moves: ['d4'] }]).length, 2);
assert.equal(resultsSince(AB, 3_000_000), AB.attempts.length + AB.endgames.length + AB.maia.games.length
  - [...base.attempts, ...base.endgames, ...base.maia.games].length);
console.log('✓ backup files');

// 6b) Kinds of results from a newer app version (logs of {u, t}) travel through this build untouched.
{
  const newer = { v: 2, attempts: [], memo: [{ u: 'm1', t: 10, game: 'x', ok: true }], junk: 5, odd: [{ a: 1 }] };
  const other = { v: 2, attempts: [], memo: [{ u: 'm2', t: 20 }, { u: 'm3', t: 30 }], del: ['m3'] };
  const n = normaliseProgress(newer);
  assert.deepEqual(n.memo, newer.memo, 'unknown log kept');
  assert.ok(!('junk' in n) && !('odd' in n), 'anything that is not a log is left out');
  assert.deepEqual(mergeProgress(newer, other).memo.map((x) => x.u), ['m1', 'm2'], 'logs merged, deletions honoured');
  assert.ok(!('memo' in mergeProgress(newer, { v: 2, clearedAt: 50 })), 'a reset clears them too');
  assert.deepEqual(progressSince(n, 5).memo.map((x) => x.u), ['m1'], 'and they go out with the next sync');
  assert.ok(!('memo' in progressSince(n, 15)), 'only when new');
  console.log('✓ kinds of results from newer app versions are kept');
}
// 6c) Sync re-downloads everything only when MODEL goes up. Changing the kinds of data this build knows
// (or a kind's shape) without raising MODEL could let a device with an older build drop data: so when
// this fails, raise MODEL in progress-model.js and add its line here.
{
  const KINDS_AT = { 1: 'attempts clearedAt del drills endgames games maia ratings rounds v votes' };
  assert.equal([...KNOWN].sort().join(' '), KINDS_AT[MODEL], 'the kinds of data changed: raise MODEL in progress-model.js and add its line here');
  console.log(`✓ progress format for sync: MODEL ${MODEL}`);
}

// 7) Speed: a big history merges quickly.
const big = session(normaliseProgress(null), 'devA', 1, 20000);
const t0 = performance.now(); mergeProgress(clone(big), clone(A)); const ms = performance.now() - t0;
console.log(`✓ merge of ${big.attempts.length + A.attempts.length} attempts in ${ms.toFixed(0)} ms`);
console.log('all model tests passed');
