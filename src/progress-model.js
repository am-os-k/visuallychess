// Progress format, merging and backup files. Pure functions only (no DOM, no storage), so the
// same code can run in the app, in tests, and later on a sync server.
//
// Format 2 is built so that progress from several devices can be combined:
//   attempts[]    puzzle results (Tactics and Opening)   → those ratings are recalculated from them
//                 h = the rating track: hidden plies (2–20, Visualisation tactics), "o:board:12"
//                 (Opening), "blind" (Blind tactics, December 2026: own puzzles-seen list, see isRated);
//                 c: 1 = played casual (December 2026): never rated, but the puzzle counts as played
//   endgames[]    endgame conversion results
//   maia.games[]  games against Maia                     → Maia ratings are recalculated from them
//                 (one rating per view and time control: the modes "round", "blind" (hidden pieces),
//                 "moves" (legal moves), "keys" (keyboard), the parked "board"; untimed = the view
//                 alone, timed ones add the clock: "blind:3+2" …)
//   rounds[]      a bin (one rating track) played through: when, its size, the rating then. After
//                 that its puzzles start over and are rated once more (see deriveRatings)
//   games{}       miniature practice per game: best score, mastered, last time, runs per device,
//                 tag/untag = when it was added to / removed from "Memorised" (latest wins)
//   votes[]       thumbs up/down: { u, id, v: 1 | -1, t } after a puzzle (Tactics and Opening, id =
//                 the Lichess puzzle id) or an endgame position (id = its key, e.g. "pz:abc12" or
//                 "drill:kq", plus its fen); an item's vote is its latest one (voteOf)
//   memo[], mygames[], folders[]  Memorisation: finished runs from memory, the games you added and
//                 your folders (src/memo.js; deleting a folder puts its id in del[], which also drops
//                 the games in it: entries with that id as f). Logs this build doesn't list in KNOWN, so builds from before them
//                 and the sync server carry them along unchanged (no MODEL change).
//   pzruns[]      Tactics → Blind storm and Blind streak (src/runs.js): { u, t, m: 'storm' | 'streak',
//                 s: puzzles solved, end: 'mistake' | 'time' | 'all' | 'stop', hi: hardest solved,
//                 x: mistakes made (since 3 lives, Dec 2026; older runs had none: one ended the run) };
//                 the best score per mode is its high score. Not in KNOWN either (like memo).
//   drills[]      timed runs of the drills under More: { u, t, d: drill key (e.g. "coord:find",
//                 "colour", "knight:path"), s: score, m: mistakes }; the best score per drill is its high score
//   del[]         ids of results removed afterwards (e.g. a retried endgame), so they stay removed
//   clearedAt     time of the last "Reset", so a reset also applies to older copies
// Every result has a unique id `u`. mergeProgress(a, b) keeps the union, and gives the same
// answer in any order and when repeated, so a backup can be merged in either direction, as
// often as you like. A future sync server (sync code or "Log in with Lichess") only has to
// store one merged copy per person and run the same merge: see README, "Sync later".
import { glicko2 } from './glicko2.js';

export const APP_ID = 'visuallychess';
const OLD_APP_IDS = ['blind-tactics'];   // the app's name before December 2026
export const FORMAT = 2;
export const NEW_RATING = { r: 1500, rd: 500, vol: 0.09, n: 0, w: 0, best: null, hist: [] };
export const MAIA_START = { r: 1500, rd: 350, vol: 0.06 };
export const MAIA_RD = 60;            // Maia's rating counts as well known
export const PUZZLE_RD = 80;          // used when a puzzle's own RD is unknown
export const provisional = (r) => r.rd > 110;

const arr = (x) => (Array.isArray(x) ? x : []);
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const hasTime = (x) => isObj(x) && Number.isFinite(x.t);
// kinds of data this build knows; any other log (entries with u and t) is carried along as it is
export const KNOWN = new Set(['v', 'ratings', 'attempts', 'rounds', 'endgames', 'votes', 'drills', 'games', 'del', 'clearedAt', 'maia']);
/**
 * How progress is stored, for sync. Bump it when a change could be lost by an older app build: a new
 * kind of data that is not a log (entries with u and t), or a new shape for an existing kind. After an
 * update that bumps it, each device downloads everything from the sync server once, and the server
 * takes a combined copy only from a device with the newest MODEL. test-merge.mjs fails when KNOWN
 * changes without a bump.
 */
export const MODEL = 1;
const isLog = (v) => Array.isArray(v) && v.length > 0 && v.every((x) => isObj(x) && typeof x.u === 'string' && hasTime(x));
/** Names of the logs from newer app versions that this build carries along without knowing them. */
export const otherLogs = (p) => Object.keys(p).filter((k) => !KNOWN.has(k) && isLog(p[k]));
const byTime = (a, b) => a.t - b.t || (a.u < b.u ? -1 : a.u > b.u ? 1 : 0);

// ------------------------------------------------------------------- ids ---
function randomPart(n) {
  const a = new Uint8Array(n);
  (globalThis.crypto || { getRandomValues: (x) => x.map(() => Math.floor(Math.random() * 256)) }).getRandomValues(a);
  return Array.from(a, (x) => (x % 36).toString(36)).join('');
}
/** A new unique id for a result or a device: time + random, e.g. "mj3k2x1a-4fz0q". */
export const newId = (t = Date.now()) => `${t.toString(36)}-${randomPart(5)}`;
function fnv(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}
// Results saved before format 2 have no id. They get one made from their content, so the
// same old result on two devices gets the same id and is counted once.
const withId = (x, kind, fields) => (typeof x.u === 'string' ? x : { ...x, u: `L${x.t.toString(36)}${kind}${fnv(JSON.stringify(fields))}` });

// Opening ratings: one per board view and game length, "o:board:12" (5 to 20 plies).
// From early to 9 December 2026 the short games (5–8 plies) shared one warm-up rating, "o:board:w".
// Those results go back to the rating of their own length when the puzzle is known (deriveRatings
// with puzzlePly); the rest (e.g. the 4-ply puzzles of early 2026) stay on "o:board:w".
export const opTrack = (view, ply) => `o:${view}:${ply}`;
const OLD_SHORT = /^o:([a-z]+):([1-4])$/;
const fixTrack = (h) => { const m = OLD_SHORT.exec(String(h)); return m ? `o:${m[1]}:w` : h; };
const WARMUP = /^o:([a-z]+):w$/;
// Tactics → Blind tactics (December 2026): one rating, track "blind". Its puzzles were maybe played in
// Visualisation tactics or Opening already (a different exercise): there they count once more.
export const BLIND_TRACK = 'blind';
export const isBlindTrack = (h) => String(h) === BLIND_TRACK;
/** Maia rating key: untimed games keep the view alone ("blind"), timed ones add the clock ("blind:3+2"). */
export const maiaKey = (view, tc) => (tc && tc !== 'untimed' ? `${view}:${tc}` : view);

// ------------------------------------------------------------- normalise ---
/** Any stored or imported progress (format 1 or 2, possibly damaged) → a clean format-2 object. */
export function normaliseProgress(p) {
  if (!isObj(p)) p = {};
  const out = {
    v: FORMAT,
    ratings: isObj(p.ratings) ? p.ratings : {},
    attempts: arr(p.attempts).filter((a) => hasTime(a) && a.id != null).map((a) => withId(a, 'a', [a.id, a.h, !!a.ok]))
      .map((a) => (OLD_SHORT.test(String(a.h)) ? { ...a, h: fixTrack(a.h) } : a)),
    rounds: arr(p.rounds).filter((x) => hasTime(x) && x.h != null).map((x) => withId(x, 'r', [x.h, x.t])),
    endgames: arr(p.endgames).filter(hasTime).map((e) => withId(e, 'e', [e.key, e.mode, !!e.ok])),
    votes: arr(p.votes).filter((x) => hasTime(x) && x.id != null && (x.v === 1 || x.v === -1)).map((x) => withId(x, 'v', [x.id, x.v, x.t])),
    drills: arr(p.drills).filter((x) => hasTime(x) && typeof x.d === 'string' && Number.isFinite(x.s)).map((x) => withId(x, 'd', [x.d, x.s, x.t])),
    games: {},
    del: arr(p.del).filter((u) => typeof u === 'string'),
    clearedAt: Number.isFinite(p.clearedAt) ? p.clearedAt : 0,
  };
  for (const [id, s] of Object.entries(isObj(p.games) ? p.games : {})) {
    if (!isObj(s)) continue;
    const runs = isObj(s.runs) ? { ...s.runs } : { L: Number(s.n) || 0 };   // old: one total
    out.games[id] = { ...s, runs, n: sum(runs) };
  }
  if (isObj(p.maia)) {
    out.maia = { ...p.maia, games: arr(p.maia.games).filter(hasTime).map((g) => withId(g, 'm', [g.view, g.elo, g.score, g.plies])) };
  }
  // Kinds this build doesn't know yet (added by a newer app version) travel along untouched, as long
  // as they are logs: lists of entries with an id (u) and a time (t). So a new kind of result never
  // needs a change in older builds or in the sync function.
  for (const [k, v] of Object.entries(p)) if (!KNOWN.has(k) && isLog(v)) out[k] = v.map((x) => ({ ...x }));
  return out;
}

const sum = (o) => Object.values(o).reduce((s, x) => s + (Number(x) || 0), 0);
/** High score of one drill (timed runs only are stored): { best, n, avg of the last 10, last } or null. */
export function drillStats(p, d) {
  const runs = (p.drills || []).filter((x) => x.d === d).sort(byTime);
  if (!runs.length) return null;
  const last10 = runs.slice(-10);
  return { best: Math.max(...runs.map((x) => x.s)), n: runs.length, last: runs[runs.length - 1],
    avg: last10.reduce((a, x) => a + x.s, 0) / last10.length };
}
/** High score of Blind storm or Blind streak (m): { best, week: best of the last 7 days, n, avg of
 *  the last 10, last } or null. now: for tests. */
export function runStats(p, m, now = Date.now()) {
  const runs = (Array.isArray(p.pzruns) ? p.pzruns : []).filter((x) => x.m === m && Number.isFinite(x.s)).sort(byTime);
  if (!runs.length) return null;
  const last10 = runs.slice(-10), week = runs.filter((x) => x.t >= now - 7 * 864e5);
  return { best: Math.max(...runs.map((x) => x.s)), week: week.length ? Math.max(...week.map((x) => x.s)) : null,
    n: runs.length, last: runs[runs.length - 1], avg: last10.reduce((a, x) => a + x.s, 0) / last10.length };
}
/** A puzzle's thumbs up (1) or down (-1): its latest vote, or 0. */
export function voteOf(p, id) {
  let best = null;
  for (const x of p.votes || []) if (x.id === id && (!best || byTime(best, x) < 0)) best = x;
  return best ? best.v : 0;
}

/** Count one finished practice run of a miniature, per device, so merging can't double-count. */
export function countRun(entry, deviceId) {
  entry.runs ||= {};
  entry.runs[deviceId] = (entry.runs[deviceId] || 0) + 1;
  entry.n = sum(entry.runs);
}

// ----------------------------------------------------------------- merge ---
// Same id on both sides: normally identical. If not (an older copy without a field), keep
// the fuller one; ties are broken by content so the result doesn't depend on the order.
function pick(x, y) {
  const kx = Object.keys(x).length, ky = Object.keys(y).length;
  if (kx !== ky) return kx > ky ? x : y;
  const sx = JSON.stringify(x), sy = JSON.stringify(y);
  return sx >= sy ? x : y;
}
function unionLog(xs, ys, keep) {
  const m = new Map();
  for (const x of [...xs, ...ys]) {
    if (!keep(x)) continue;
    const prev = m.get(x.u);
    m.set(x.u, prev ? pick(prev, x) : x);
  }
  return [...m.values()].map((x) => ({ ...x })).sort(byTime);   // copies: the inputs stay untouched
}
function mergeGame(x, y) {
  if (!x || !y) return { ...(x || y) };
  const runs = { ...x.runs };
  for (const [k, n] of Object.entries(y.runs || {})) runs[k] = Math.max(runs[k] || 0, n);
  const better = (a, b) => (!a ? b : !b ? a : (b.mistakes < a.mistakes || (b.mistakes === a.mistakes && (b.helped ?? 0) < (a.helped ?? 0))) ? b : a);
  const out = { ...x, ...y, runs, n: sum(runs), last: Math.max(x.last || 0, y.last || 0) };
  for (const k of ['tag', 'untag']) { const t = Math.max(x[k] || 0, y[k] || 0); if (t) out[k] = t; else delete out[k]; }
  if (!out.last) delete out.last;
  const best = better(x.best, y.best);
  if (best) out.best = best; else delete out.best;
  if (x.mastered || y.mastered) out.mastered = true; else delete out.mastered;
  return out;
}

/** Combine two progress objects. Ratings are recalculated (pass the puzzle RD lookup for old results). */
export function mergeProgress(a, b, opts = {}) {
  a = normaliseProgress(a); b = normaliseProgress(b);
  const clearedAt = Math.max(a.clearedAt, b.clearedAt);
  const del = [...new Set([...a.del, ...b.del])].sort();
  const gone = new Set(del);
  const keep = (x) => x.t > clearedAt && !gone.has(x.u);
  const out = { v: FORMAT, ratings: {}, attempts: unionLog(a.attempts, b.attempts, keep),
    endgames: unionLog(a.endgames, b.endgames, keep), rounds: unionLog(a.rounds, b.rounds, keep),
    votes: unionLog(a.votes, b.votes, keep), drills: unionLog(a.drills, b.drills, keep), games: {}, del, clearedAt };
  for (const id of new Set([...Object.keys(a.games), ...Object.keys(b.games)])) {
    const g = mergeGame(a.games[id], b.games[id]);
    if (!clearedAt || Math.max(g.last || 0, g.tag || 0, g.untag || 0) > clearedAt) out.games[id] = g;
  }
  if (a.maia || b.maia) out.maia = { ...(a.maia || {}), ...(b.maia || {}), games: unionLog(a.maia?.games || [], b.maia?.games || [], keep) };
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (KNOWN.has(k)) continue;
    const log = unionLog(a[k] || [], b[k] || [], (x) => keep(x) && !(typeof x.f === 'string' && gone.has(x.f)));   // f: its folder
    if (log.length) out[k] = log;
  }
  return deriveRatings(out, opts);
}

// ------------------------------------------------------- derived ratings ---
/** Times a track's bin was played through, oldest first. */
export const roundsOf = (p, h) => (p.rounds || []).filter((x) => String(x.h) === String(h)).sort(byTime);
/** Start of the track's current round (0 = never finished). */
export const roundStart = (p, h, before = Infinity) => {
  let t = 0;
  for (const x of p.rounds || []) if (String(x.h) === String(h) && x.t < before && x.t > t) t = x.t;
  return t;
};
/**
 * Is a result rated? The first attempt at a puzzle ever is (as on Lichess). Once a track's bin has
 * been played through, each of its puzzles is rated once more per new round on that track.
 * seen: ids attempted so far (Blind tactics: on its own track; the others: on every other track);
 * played(h, since): ids attempted on track h since time `since`.
 */
export function isRated(p, a, seen, played) {
  if (!seen.has(a.id)) return true;
  const since = roundStart(p, a.h, a.t);
  return since > 0 && !played(a.h, since).has(a.id);
}

/**
 * Recalculate every rating by replaying the results in time order (Glicko-2 with no time
 * decay, exactly as when they were played). Rated: see isRated.
 * opts.puzzleRd(id) gives a puzzle's RD for old results that didn't store it.
 */
export function deriveRatings(p, { puzzleRd, puzzlePly } = {}) {
  // warm-up results back to their own length (see opTrack)
  if (puzzlePly) {
    for (const a of p.attempts) {
      const m = WARMUP.exec(String(a.h)), ply = m && puzzlePly(a.id);
      if (ply >= 5 && ply <= 8) a.h = `o:${m[1]}:${ply}`;
    }
  }
  const tracks = {}, seenV = new Set(), seenB = new Set(), byTrack = new Map();   // track → [[t, id]] so far
  const played = (h, since) => new Set((byTrack.get(String(h)) || []).filter(([t]) => t > since).map(([, id]) => id));
  for (const a of [...p.attempts].sort(byTime)) {
    const seen = isBlindTrack(a.h) ? seenB : seenV;
    const rated = !a.c && isRated(p, a, seen, played);
    seen.add(a.id);
    if (!byTrack.has(String(a.h))) byTrack.set(String(a.h), []);
    byTrack.get(String(a.h)).push([a.t, a.id]);
    if (!rated) { a.d = null; continue; }
    const t = tracks[a.h] ||= { ...NEW_RATING, hist: [] };
    const rd = a.prd || puzzleRd?.(a.id) || PUZZLE_RD;
    const after = glicko2(t, { r: a.pr, rd }, a.ok ? 1 : 0);
    a.d = Math.round(after.r) - Math.round(t.r);
    const best = provisional(after) ? t.best : Math.max(t.best ?? 0, Math.round(after.r));
    t.hist.push([a.t, Math.round(after.r), Math.round(after.rd)]);
    Object.assign(t, after, { n: t.n + 1, w: t.w + (a.ok ? 1 : 0), best });
  }
  p.ratings = tracks;
  if (p.maia) {
    const st = { blind: { ...MAIA_START }, board: { ...MAIA_START } };
    for (const g of [...p.maia.games].sort(byTime)) {
      const k = maiaKey(g.view, g.tc);
      const before = st[k] ||= { ...MAIA_START };
      if (!g.rated) { g.before = g.after = Math.round(before.r); continue; }
      const after = glicko2(before, { r: g.elo, rd: MAIA_RD }, g.score);
      g.before = Math.round(before.r); g.after = Math.round(after.r);
      st[k] = after;
    }
    Object.assign(p.maia, st);
  }
  return p;
}

// ------------------------------------------------------------- summaries ---
/** Ids of every result, for comparing two copies. */
export function resultIds(p) {
  const ids = (l) => new Set((Array.isArray(l) ? l : []).map((x) => x.u));
  return { attempts: ids(p.attempts), endgames: ids(p.endgames), maia: ids(p.maia?.games), drills: ids(p.drills),
    memo: ids(p.memo), mygames: ids(p.mygames), folders: ids(p.folders), pzruns: ids(p.pzruns) };
}
export function counts(p) {
  return { attempts: p.attempts.length, endgames: p.endgames.length, maia: p.maia?.games?.length || 0,
    miniatures: Object.values(p.games).filter((g) => g.n > 0).length, drills: (p.drills || []).length,
    memo: (p.memo || []).length, mygames: (p.mygames || []).length, pzruns: (p.pzruns || []).length };
}
/** Number of results in p newer than time t (for the backup reminder). */
export function resultsSince(p, t) {
  let n = 0;
  for (const list of [p.attempts, p.endgames, p.maia?.games || [], p.drills || [], p.memo || [], p.pzruns || []]) for (const x of list) if (x.t > t) n++;
  return n;
}
/** What changed from `before` to `after` (e.g. a merge): results added and removed, per kind. */
export function compare(before, after) {
  const B = resultIds(before), A = resultIds(after);
  const out = { added: {}, removed: {} };
  for (const k of Object.keys(B)) {
    out.added[k] = [...A[k]].filter((u) => !B[k].has(u)).length;
    out.removed[k] = [...B[k]].filter((u) => !A[k].has(u)).length;
  }
  const runs = (p) => Object.values(p.games).reduce((s, g) => s + (g.n || 0), 0);
  out.added.runs = Math.max(0, runs(after) - runs(before));
  out.removed.runs = Math.max(0, runs(before) - runs(after));
  out.changed = Object.values(out.added).some(Boolean) || Object.values(out.removed).some(Boolean);
  return out;
}

// ---------------------------------------------------------- backup files ---
/** The backup file's contents. Includes the (recalculated) ratings for reading convenience. */
export function makeBackup({ progress, settings, settingsAt = 0, device = null, build = '' }) {
  return { app: APP_ID, kind: 'backup', format: FORMAT, exported: new Date().toISOString(), build,
    device, settingsAt, settings, progress };
}
/** Parse a backup file or pasted text. Accepts format 1 ("Copy progress" before Dec 2026) and 2. */
export function readBackup(text) {
  let d;
  try { d = JSON.parse(String(text).trim()); } catch { throw new Error("this isn't a backup file from this app"); }
  if (!isObj(d) || ![APP_ID, ...OLD_APP_IDS].includes(d.app) || !isObj(d.progress)) throw new Error("this isn't a backup file from this app");
  const format = Number(d.format || d.v || 1);
  if (format > FORMAT) throw new Error('this backup comes from a newer version of the app. Reload the app to update it, then try again');
  const exported = Date.parse(d.exported) || null;
  return { format, exported, device: isObj(d.device) ? d.device : null,
    settings: isObj(d.settings) ? d.settings : null, settingsAt: Number(d.settingsAt) || exported || 0,
    progress: normaliseProgress(d.progress) };
}

/** Saved opening lines from both sides (by name and moves), so applying settings never loses one. */
export function unionSavedLines(a = [], b = []) {
  const out = [], seen = new Set();
  for (const l of [...arr(a), ...arr(b)]) {
    if (!isObj(l) || !Array.isArray(l.moves)) continue;
    const k = `${l.name}|${l.moves.join(' ')}`;
    if (!seen.has(k)) { seen.add(k); out.push(l); }
  }
  return out;
}

// ------------------------------------------------------------------ sync ---
/**
 * The part of p a device sends when it syncs again: results from `since` on (its own clock), plus
 * what was deleted and the last reset, so the server copy (merged with mergeProgress) catches up.
 * Results merged in from other devices may come along too; merging twice changes nothing.
 */
export function progressSince(p, since) {
  const recent = (x) => x.t > since;
  const out = { v: FORMAT, attempts: p.attempts.filter(recent), endgames: p.endgames.filter(recent),
    rounds: p.rounds.filter(recent), votes: (p.votes || []).filter(recent), drills: (p.drills || []).filter(recent), games: {}, del: p.del, clearedAt: p.clearedAt };
  for (const [id, g] of Object.entries(p.games || {})) if (Math.max(g.last || 0, g.tag || 0, g.untag || 0) > since) out.games[id] = g;
  if (p.maia) out.maia = { games: p.maia.games.filter(recent) };
  for (const k of otherLogs(p)) { const l = p[k].filter(recent); if (l.length) out[k] = l; }
  return out;
}
/** Progress without what the app recalculates anyway (ratings and their history): the stored copy. */
export function withoutRatings(p) {
  const out = { ...p };
  delete out.ratings;
  return out;
}
