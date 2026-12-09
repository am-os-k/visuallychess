// Unit tests (plain Node) for rounds, warm-up tracks and Maia ratings per time control:
//   node test-rounds.mjs
import assert from 'node:assert/strict';
import { normaliseProgress, mergeProgress, deriveRatings, opTrack, maiaKey, roundStart, roundsOf } from './src/progress-model.js';
import { maiaThinkMs, parseTc, tcSpeed } from './src/timecontrol.js';

// every opening length has its own track (the warm-up of 5–8 plies is gone since 9 Dec 2026)
assert.equal(opTrack('board', 5), 'o:board:5');
assert.equal(opTrack('none', 8), 'o:none:8');
assert.equal(opTrack('empty', 9), 'o:empty:9');
// old 1–4 ply tracks still go to the old warm-up; 5–8 stay as they are
const old = normaliseProgress({ attempts: [{ id: 'A', h: 'o:board:6', ok: true, t: 1, pr: 1500 }, { id: 'B', h: 'o:board:12', ok: true, t: 2, pr: 1500 }, { id: 'C', h: 6, ok: true, t: 3, pr: 1500 }, { id: 'D', h: 'o:none:4', ok: true, t: 4, pr: 1500 }] });
assert.deepEqual(old.attempts.map((a) => a.h), ['o:board:6', 'o:board:12', 6, 'o:none:w']);
// warm-up results go back to their own length when the puzzle is known; unknown ones (and 4-ply) stay
const ply = { W5: 5, W8: 8, W4: 4 };
const wp = deriveRatings(normaliseProgress({ attempts: ['W5', 'W8', 'W4', 'Wx'].map((id, i) => ({ u: `w${i}`, id, h: 'o:board:w', ok: true, t: 10 + i, pr: 1500, prd: 80 })) }), { puzzlePly: (id) => ply[id] });
assert.deepEqual(wp.attempts.map((a) => a.h), ['o:board:5', 'o:board:8', 'o:board:w', 'o:board:w']);
assert.ok(wp.ratings['o:board:5'] && wp.ratings['o:board:8'] && wp.ratings['o:board:w'].n === 2);
// … also in a merge (a device that still has them as warm-up)
const wm = mergeProgress(normaliseProgress({}), normaliseProgress({ attempts: [{ u: 'z1', id: 'W5', h: 'o:empty:w', ok: false, t: 5, pr: 1500, prd: 80 }] }), { puzzlePly: (id) => ply[id] });
assert.equal(wm.attempts[0].h, 'o:empty:5');

// rated: first attempt ever; after a round of its track, once more per round
const at = (id, h, t, ok = true) => ({ u: `u${t}`, id, h, ok, t, pr: 1500, prd: 80 });
const p = normaliseProgress({
  attempts: [at('A', 12, 10), at('A', 12, 20), at('B', 12, 30), at('A', 12, 50), at('A', 12, 60), at('A', 8, 70), at('B', 12, 80)],
  rounds: [{ h: 12, t: 40, size: 2, r: 1600, n: 2, w: 2 }],
});
deriveRatings(p);
const rated = p.attempts.map((a) => a.d != null);
assert.deepEqual(rated, [true, false, true, true, false, false, true], 'rated once per round, per track');
assert.equal(p.ratings[12].n, 4);
assert.equal(roundStart(p, 12), 40);
assert.equal(roundStart(p, 12, 35), 0);
assert.equal(roundsOf(p, 12).length, 1);

// rounds survive a merge, once
const q = normaliseProgress({ rounds: [{ h: 12, t: 40, size: 2, r: 1600, n: 2, w: 2 }, { h: 'o:board:w', t: 90, size: 103, r: 1500, n: 3, w: 1 }] });
const m = mergeProgress(p, q);
assert.equal(m.rounds.length, 2);
assert.equal(mergeProgress(m, p).rounds.length, 2);

// Maia: one rating per view and time control; untimed keeps the old key
assert.equal(maiaKey('blind', 'untimed'), 'blind');
assert.equal(maiaKey('blind', undefined), 'blind');
assert.equal(maiaKey('board', '3+2'), 'board:3+2');
const g = (view, tc, score, t) => ({ u: `g${t}`, t, view, ...(tc ? { tc } : {}), elo: 1500, score, rated: true, plies: 40, color: 'white', reason: 'x' });
const mp = deriveRatings(normaliseProgress({ maia: { games: [g('blind', null, 1, 1), g('blind', '3+2', 0, 2), g('blind', '3+2', 0, 3), g('board', '10+0', 1, 4)] } }));
assert.ok(mp.maia.blind.r > 1500 && mp.maia['blind:3+2'].r < 1500 && mp.maia['board:10+0'].r > 1500 && mp.maia.board.r === 1500);

// clocks and Maia's thinking time
assert.deepEqual(parseTc('3+2'), { ms: 180000, inc: 2000 });
assert.equal(parseTc('untimed'), null);
assert.equal(tcSpeed('1+0'), 0); assert.equal(tcSpeed('30+20'), 1); assert.equal(tcSpeed('untimed'), null);
const fixed = () => 0.5;
const obvious = maiaThinkMs({ tc: '5+0', ply: 30, leftMs: 200000, top: 0.95, rand: fixed });
const unclear = maiaThinkMs({ tc: '5+0', ply: 30, leftMs: 200000, top: 0.2, rand: fixed });
const opening = maiaThinkMs({ tc: '5+0', ply: 2, leftMs: 300000, top: 0.5, rand: fixed });
assert.ok(obvious < unclear && opening < unclear, `obvious ${obvious} < unclear ${unclear}, opening ${opening}`);
assert.ok(maiaThinkMs({ tc: '30+20', ply: 30, leftMs: 1e6, top: 0.3, rand: fixed }) > maiaThinkMs({ tc: '1+0', ply: 30, leftMs: 40000, top: 0.3, rand: fixed }));
for (let i = 0; i < 200; i++) {   // never more than it has, little in time trouble
  const t = maiaThinkMs({ tc: '1+0', ply: 60, leftMs: 3000, top: Math.random() });
  assert.ok(t <= 3000 * 0.06 + 1, `time trouble ${t}`);
}
assert.ok(maiaThinkMs({ tc: 'untimed', ply: 10, leftMs: Infinity, computedMs: 100 }) === 250);
console.log('all round / warm-up / time-control model tests passed');
