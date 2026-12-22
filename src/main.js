// visuallychess — app logic.
// Board stays at the position N plies before the puzzle; the user visualises the
// listed moves and types the solution in algebraic notation.
import { makeBoard, setInputPrefs } from './board.js';
import { blindInput } from './blindinput.js';
import { Chess } from 'chess.js';
import { glicko2 } from './glicko2.js';
import { themeName } from './themes.js';
import { initOpenings, openingMatches, describeFilter } from './openings.js';
import { initEndgames, endgameSettings } from './endgame.js';
import { initMemo } from './memo.js';
import { createAnalysis } from './analysis.js';
import { initPlay, PLAY_VIEWS, playSettings } from './play.js';
import { initDrills, drillSettings, DRILL_ROWS } from './drills.js';
import { initRuns, RUN_NAMES, eligible as runEligible } from './runs.js';
import { initInstall } from './install.js';
import { initGuide, guideHtml } from './guide.js';
import { initFeedback } from './feedback.js';
import { createStore, fetchKept } from './puzzlestore.js';
import { FEATURES, parkFeatures, isOn, testFeatures, setTestFeatures } from './features.js';
import { LICHESS, startLogin, loadAuth, onAuthChange, checkAuth, logout, isInstalledApp } from './lichess.js';
import { createSync } from './sync.js';
import { maia } from './maia.js';
import { Engine, keepStockfish } from './engine.js';
import { TIME_CONTROLS, tcName, tcSpeed } from './timecontrol.js';
import { net } from './net.js';
import { interpret, sameMove, normalise, resolveMove, isPromotion, notationPrefs } from './notation.js';
import { normaliseProgress, mergeProgress, deriveRatings, newId, makeBackup, readBackup, compare, counts,
  unionSavedLines, NEW_RATING, provisional, PUZZLE_RD, opTrack, roundStart, roundsOf, isRated, maiaKey, drillStats, runStats,
  BLIND_TRACK, isBlindTrack } from './progress-model.js';
import { KEY_META, loadMeta, saveMeta, backupFileName, canShareFile, shareFirst, downloadFile, shareFile, keepStorage,
  backupStatus, ago, REMIND_EVERY } from './backup.js';
import { $, esc, ratingsOff } from './util.js';
import { initRelease, VERSION, isBeta } from './release.js';
import { initCounter, played, countingOff, setCountingOff, lowWanted, runningLow } from './counter.js';
import { addressKind, homeUrl } from './address.js';
import { linkTarget, addressTarget, linkFor, showLink } from './links.js';

// ?test=1 in the address switches test features on for this browser, ?test=0 off (src/features.js)
try {
  const q = new URLSearchParams(location.search);
  if (q.has('test')) {
    setTestFeatures(q.get('test') !== '0');
    q.delete('test');
    const rest = q.toString();
    history.replaceState(null, '', location.pathname + (rest ? `?${rest}` : '') + location.hash);
  }
} catch { /* fine */ }
parkFeatures();   // hide the parts of parked features (src/features.js)

// ------------------------------------------------------------------ storage --
const KEY_S = 'bt.v1.settings', KEY_P = 'bt.v1.progress';
// A phone: a touch screen whose short side is under 600 px. If the browser can't tell, count it as
// one (the on-screen keypad is then on by default everywhere until switched off).
const isPhone = () => {
  try {
    if (!window.matchMedia || !window.screen?.width) return true;
    return matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600;
  } catch { return true; }
};
const DEFAULTS = { plies: 6, diff: '0', rmin: 1000, rmax: 2000, bmin: 1500, bmax: 3200, close: false,
  themes: [], board: 'brown', coords: true, keypad: false, moveRows: 'pairs',
  side: 'any', openFilter: null, savedLines: [], rep: null, opView: 'board', offline: false,
  opBin: 12,          // Opening game length: 5…20 plies (with opPairs: 5, 7 … 19 = 5–6, 7–8 …)
  opPairs: false,     // "Combine White and Black": lengths in pairs, 9–10, 11–12 …
                      // (a first visit starts at 2 hidden plies and 5–6 plies combined: FIRST_VISIT)
  opRange: { on: false, lo: 9, hi: 14 },   // Opening "Custom range" of game lengths
  tRange: { on: false, lo: 4, hi: 8 },     // Tactics "Custom range" of hidden plies
  oppArrow: true,     // blindfold boards: arrow for the opponent's last move
  engineOn: false,    // after a puzzle or game: Stockfish's best moves + evaluation (switch under the board)
  engineLines: 1,     // how many of its best lines (1–3)
  dragMoves: false,   // moves by dragging on the board (Settings → Board & input; typing always works;
                      // with dragging and clicking both off, both work on the board after a puzzle or game).
                      // A first visit starts with it on where there's no touch screen (below)
  dragWarned: false,  // touch screens: the "board no longer scrolls" note was shown (first time dragging is switched on)
  clickMoves: false,  // moves by clicking two squares (a first visit starts with it on, below)
  mgShare: 60,        // Tactics: % of puzzles from the middlegame side (every puzzle not tagged endgame,
                      // opening-phase ones included); the rest endgames (Tactics settings)
  tInfo: false,       // Tactics settings: game info (time control, players, opening) while solving
  oInfo: false,       // Opening settings: the same for opening puzzles
  opDiff: '0',        // Opening settings: difficulty, separate from Tactics since December 2026
  // Both training modes filter by themes, openings and blunderer rating, each with its own choice:
  // Tactics uses themes / tOpenFilter / bmin–bmax, Opening uses oThemes / openFilter / oBmin–oBmax.
  tOpenFilter: null, oThemes: [], oBmin: 1500, oBmax: 3200,
  // Tactics → Blind tactics (December 2026) has its own copy of the Tactics filters (no hidden plies)
  bDiff: '0', bRmin: 1000, bRmax: 2000, bSide: 'any', bThemes: [], bOpenFilter: null, bBmin: 1500, bBmax: 3200, bInfo: false,
  // Blind tactics: phase mix, one slider with two dots (%), left to right: opening up to lo, middlegame
  // from lo to hi, endgame from hi (Lichess's own phase tags). Its own puzzle pool is about 10 / 70 / 20.
  bMix: { lo: 10, hi: 80 },
  // Rated or casual puzzles, per mode (December 2026): casual ones never change the rating
  tCasual: false, oCasual: false, bCasual: false,
  guides: { off: false, seen: {} },   // page guides (src/guide.js): "Don't show page guides", and the pages
                      // whose guide this browser has had ({ home: 1, train: 1, … })
  drawArrows: false,  // Settings: draw arrows with the right mouse button (off: it helps you see)
  autoQueen: false,   // Settings: promote to a queen without asking
  hideRatings: false, // Settings: hide ratings and high scores everywhere (they're still kept)
  bookMin: 100 };     // Opening training: leave out games whose rarest move in the first 6 plies was
                      // chosen in fewer than this share of Lichess games from that position
                      // (hundredths of a percent: 0 = off, 50, 100 = 1 %, 200; pipeline `book`)
// A first visit starts with the easiest puzzles instead (below): returning browsers keep DEFAULTS.
const FIRST_VISIT = { plies: 2, opBin: 5, opPairs: true };
function load(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch { return fallback; }
}
// keys starting with _ are derived caches and are not saved. Returns 'full' when the browser's storage
// for the site is full (about 5 MB, room for some 30,000 results), false when storage is off, else true.
function save(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val, (k, v) => (k.startsWith('_') ? undefined : v))); return true; } catch (e) {
    return e?.name === 'QuotaExceededError' || e?.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e?.code === 22 || e?.code === 1014 ? 'full' : false;
  }
}
// A fresh copy of the defaults each time (their lists and objects are never shared with settings).
const defaults = () => JSON.parse(JSON.stringify(DEFAULTS));
// A first visit: this browser has nothing of the site saved yet, no settings, no progress and no
// device id (loadMeta below saves one on every visit). Checked before anything is saved.
const firstVisit = (() => {
  try { return [KEY_S, KEY_P, KEY_META].every((k) => localStorage.getItem(k) === null); } catch { return false; }
})();
// No touch screen: only a mouse or trackpad (not phones, tablets or touch laptops). If the browser
// can't tell, count it as a touch screen.
const noTouchScreen = () => {
  try {
    return !(navigator.maxTouchPoints > 0) && !matchMedia('(any-pointer: coarse)').matches
      && matchMedia('(pointer: fine)').matches && matchMedia('(hover: hover)').matches;
  } catch { return false; }
};
let settings = { ...defaults(), ...load(KEY_S, {}) };
// Settings from older versions of the app take today's form. Runs at start, and again when the
// settings of a backup file are applied (that file may be older than this browser's settings).
function migrateSettings() {
  // Before December 2026 the Opening length was one number, opPlies (4–20).
  if (settings.opPlies !== undefined) { const n = Number(settings.opPlies) || 12; settings.opBin = Math.max(5, n); delete settings.opPlies; }
  // 9 December 2026: no more warm-up bin (5–8 plies together): it becomes 5 plies
  if (settings.opBin === 'w') settings.opBin = 5;
  for (const k of ['opRange', 'tRange']) settings[k] = { ...DEFAULTS[k], ...(settings[k] || {}) };
  // December 2026: each section has its own settings. Opening training gets its own difficulty (taken
  // over from the shared one once) and no side filter (the game length already decides who is to move:
  // an even number of plies is White, an odd one Black); "only games between players within 120 rating
  // points" is gone; the opening filter (families, moves, saved lines) applies to opening training only.
  if (!settings.opSplit) {
    if (settings.diff !== 'custom') settings.opDiff = settings.diff;
    settings.opSplit = 1;
  }
  if (!settings.opSplit2) {   // the opening mode's own blunderer range, taken over once
    settings.oBmin = settings.bmin; settings.oBmax = settings.bmax;
    settings.opSplit2 = 1;
  }
  if (!settings.bSplit) {   // Blind tactics (December 2026): starts with the Tactics difficulty, share and blunderer range
    Object.assign(settings, { bDiff: settings.diff, bRmin: settings.rmin, bRmax: settings.rmax,
      bBmin: settings.bmin, bBmax: settings.bmax });
    settings.bSplit = 1;
  }
  settings.close = false;
  if (typeof settings.opening === 'string') {   // v0.2 stored a family name here
    if (settings.opening) settings.openFilter = { kind: 'family', name: settings.opening };
    delete settings.opening;
  }
  // "My games" is parked: an opening filter made from imported games no longer applies (the imported
  // list itself stays in the settings, ready for when the feature comes back).
  if (!FEATURES.gameImport && settings.openFilter?.kind === 'rep') settings.openFilter = null;
}
migrateSettings();
// Settings → "Hide ratings and high scores" (December 2026): a class on <html> (set before anything is
// drawn, so no number flashes up). CSS hides everything marked .rt; the sections leave ratings out of
// the texts they write (util.js ratingsOff) and draw themselves again on 'vc:ratings'. Ratings are
// still calculated, so puzzles and Maia keep following your level.
function applyRatingsView() {
  const off = !!settings.hideRatings, el = document.documentElement;
  if (el.classList.contains('no-ratings') === off) return;
  el.classList.toggle('no-ratings', off);
  document.dispatchEvent(new Event('vc:ratings'));
}
applyRatingsView();
// December 2026: the on-screen keypad is on by default on phones (a touch screen whose short side is
// under 600 px, so not tablets or laptops) until it's switched off. keypadSet = chosen by hand; a
// keypad already switched on before counts as chosen.
if (!settings.keypadSet) {
  if (settings.keypad) settings.keypadSet = true;
  else settings.keypad = isPhone();
}
// December 2026: a first visit starts with moving pieces by clicking two squares, and by dragging
// too where there's no touch screen (on one, dragging stops the board from scrolling and a swipe
// becomes a move). It also starts with the easiest puzzles (20 December 2026): 2 hidden plies in
// Visualisation tactics, and games of 5–6 plies, White and Black combined, in Opening visualisation.
// Saved at once, so they stay this browser's starting point; settings saved before keep their own
// choice. Saved without the settings time, like defaults.
if (firstVisit) {
  settings.clickMoves = true;
  settings.dragMoves = noTouchScreen();
  Object.assign(settings, FIRST_VISIT);
  save(KEY_S, settings);
}
// Progress format 2 (see progress-model.js): every result has an id, so copies from several
// devices or tabs can be merged. meta = this browser's id, last backup, when settings changed.
let progress = normaliseProgress(load(KEY_P, null));
const meta = loadMeta();
const saveSettings = () => { save(KEY_S, settings); meta.settingsAt = Date.now(); saveMeta(meta); };
net.offline = !!settings.offline;
// storageFull: the last save of the progress failed, so new results live only in this page (and in
// sync, if it's on) until a backup is saved; the notice in Stats and Settings says so.
let storageFull = false;
const saveProgress = () => {
  const full = save(KEY_P, progress) === 'full';
  if (full !== storageFull) { storageFull = full; if (currentTab === 'settings') renderBackup(); }
  renderBackupNotice();
  if (!applyingSync) sync.soon();
};
// Sync with the other devices of the Lichess account (src/sync.js): what comes back is merged
// like a backup file; saved opening lines are kept from both sides.
let applyingSync = false;
const sync = createSync({
  getProgress: () => progress,
  getLines: () => settings.savedLines || [],
  apply(data, lines) {
    let got = null;
    if (data) {
      const merged = mergeProgress(progress, normaliseProgress(data), { puzzleRd, puzzlePly });
      const c = compare(progress, merged);
      if (c.changed) { applyingSync = true; try { setProgress(merged); } finally { applyingSync = false; } got = c; }
    }
    const l = unionSavedLines(settings.savedLines, lines);
    if (l.length !== (settings.savedLines || []).length) { settings.savedLines = l; saveSettings(); }
    return got;
  },
  onChange: () => { if (currentTab === 'settings') { renderAccount(); renderBackup(); } movedRender?.(); },
});
// Another tab of the app saved progress: merge it in, so neither tab overwrites the other's results.
window.addEventListener('storage', (e) => {
  if (e.key !== KEY_P || !e.newValue) return;
  try {
    const theirs = normaliseProgress(JSON.parse(e.newValue));
    const merged = mergeProgress(progress, theirs, { puzzleRd, puzzlePly });
    const missingThere = compare(theirs, merged).changed;
    if (compare(progress, merged).changed) setProgress(merged, false);
    if (missingThere) save(KEY_P, progress);
  } catch { /* ignore a damaged copy */ }
});
// Puzzles played so far: in Visualisation tactics and Opening (seen), and in Blind tactics (seenB), each
// rated once on its own (progress-model.js isRated)
const seenSets = () => [new Set(progress.attempts.filter((a) => !isBlindTrack(a.h)).map((a) => a.id)),
  new Set(progress.attempts.filter((a) => isBlindTrack(a.h)).map((a) => a.id))];
let [seen, seenB] = seenSets();
const seenFor = (h) => (isBlindTrack(h) ? seenB : seen);

// Training modes share the puzzle panel: 'tactics' (Visualisation tactics: N hidden plies), 'opening'
// (the whole game from move 1, with a board view of your choice) and 'blind' (Blind tactics, December
// 2026: the Lichess puzzle itself, and the pieces disappear after your first move). Each has its own
// rating track(s) and its own settings.
let trainMode = 'tactics', currentTab = null;
const curByMode = { tactics: null, opening: null, blind: null };
const OP_VIEWS = { board: 'starting position', empty: 'empty board', none: 'no board' };
const OP_MAX = 20, OP_MIN = 5;   // opening puzzles: 5 to 20 plies from move 1
// Opening ratings are kept per board view and per game length (like Tactics per hidden plies):
// "o:board:12" (progress-model.js opTrack; the warm-up "o:board:w" of 5–8 plies is gone since 9 Dec 2026).
// Ratings from before December 2026 may have no length ("o:board", all lengths mixed).
// Every puzzle counts for the rating of its own length, whatever bin, pair or range it came from.
const rangeOf = (r, min, max) => { const lo = Math.max(min, Math.min(r.lo, r.hi)), hi = Math.min(max, Math.max(r.lo, r.hi)); return Array.from({ length: Math.max(0, hi - lo + 1) }, (_, i) => lo + i); };
const opStops = () => Array.from({ length: OP_MAX - OP_MIN + 1 }, (_, i) => OP_MIN + i).filter((n) => !settings.opPairs || n % 2);
const opBinLengths = (b = settings.opBin) => (settings.opPairs ? [b, b + 1].filter((n) => n <= OP_MAX) : [b]);
const opLengths = () => (settings.opRange.on ? rangeOf(settings.opRange, OP_MIN, OP_MAX) : opBinLengths());
const tacticsNs = () => (settings.tRange.on ? rangeOf(settings.tRange, 2, 20) : [settings.plies]);
function fixOpBin() {   // keep opBin on a stop of the slider (pairs start at an odd length)
  let n = Math.max(OP_MIN, Math.min(OP_MAX, Number(settings.opBin) || 12));
  if (settings.opPairs && n % 2 === 0) n--;
  settings.opBin = n;
}
fixOpBin();
// The rating track a puzzle counts for: Opening by its own length, Tactics by the hidden plies shown,
// Blind tactics one track.
const trackOf = (p, N) => (trainMode === 'opening' ? opTrack(settings.opView, p.ply) : trainMode === 'blind' ? BLIND_TRACK : N);
// The track shown when no puzzle is on (and highlighted in Stats).
const trackKey = () => (trainMode === 'opening'
  ? opTrack(settings.opView, settings.opRange.on ? opLengths()[0] ?? 9 : settings.opBin)
  : trainMode === 'blind' ? BLIND_TRACK : tacticsNs()[0]);
// The bin you are working through, if it gets a "played through" popup: a single length in
// Opening, a single number of hidden plies in Tactics. Ranges and pairs don't.
function binTrack() {
  if (trainMode === 'blind') return BLIND_TRACK;
  if (trainMode === 'opening') return settings.opRange.on || settings.opPairs ? null : trackKey();
  return settings.tRange.on ? null : settings.plies;
}
const binLabel = (b) => (settings.opPairs ? `${b}–${Math.min(OP_MAX, b + 1)} plies` : `${b} plies (${pliesText(b)})`);
function trackLabel(k) {
  if (isBlindTrack(k)) return 'Blind tactics';
  const [o, view, n] = String(k).split(':');
  if (o !== 'o' || !view) return `${k} plies`;
  return `Opening · ${OP_VIEWS[view] || view} · ${n === 'w' ? 'warm-up (older, 5–8 plies)' : n ? `${n} plies` : 'mixed lengths'}`;
}
// Ids played on a track since its current round started (round 0: null = use `seen`).
function playedInRound(h) {
  const since = roundStart(progress, h);
  if (!since) return null;
  return new Set(progress.attempts.filter((a) => String(a.h) === String(h) && a.t > since).map((a) => a.id));
}
const playedSince = (h, since) => new Set(progress.attempts.filter((a) => String(a.h) === String(h) && a.t > since).map((a) => a.id));
const ratingFor = (h) => progress.ratings[h] || { ...NEW_RATING, hist: [] };
const fmtRating = (r) => `${Math.round(r.r)}${provisional(r) ? '?' : ''}`;

// -------------------------------------------------------------------- board --
const SQUARES = { brown: ['#f0d9b5', '#b58863'], blue: ['#dee3e6', '#8ca2ad'],
  green: ['#ffffdd', '#86a666'], grey: ['#dcdcdc', '#ababab'] };
function boardSvg([light, dark]) {
  let d = '';
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if ((x + y) % 2) d += `M${x} ${y}h1v1h-1z`;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 8 8' shape-rendering='crispEdges'><rect width='8' height='8' fill='${light}'/><path fill='${dark}' d='${d}'/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}
for (const t of ['brown', 'blue', 'green', 'grey']) document.documentElement.style.setProperty(`--b-${t}`, boardSvg(SQUARES[t]));

const applyInputPrefs = () => {
  setInputPrefs({ drag: !!settings.dragMoves, click: !!settings.clickMoves, draw: !!settings.drawArrows, autoQueen: !!settings.autoQueen });
  notationPrefs.autoQueen = !!settings.autoQueen;
};
applyInputPrefs();
const boardEl = $('board');
// Created movable (chessground binds its mouse/touch handlers only for a board that starts that
// way) and then made view-only: puzzles are typed; after a puzzle the analysis board allows moves.
const cg = makeBoard(boardEl, {
  coordinates: true, disableContextMenu: true,
  animation: { enabled: true, duration: 220 },
  highlight: { lastMove: true, check: true },
  movable: { free: false, color: undefined },
  drawable: { enabled: false, visible: true },
});
cg.set({ viewOnly: true });
// Moves on the board while the puzzle is on: dragged or two clicks, judged like typed ones.
const pzInput = blindInput(cg, boardEl, { active: () => !!cur && !cur.done, color: () => cur.p.color,
  promotes: (from, to) => isPromotion(cur.ch, from, to), onMove: boardMove });
// After a puzzle: step back, try other moves, Stockfish on request (src/analysis.js).
const pzAn = createAnalysis({ cg, box: $('pz-an'), settings, save: () => saveSettings(), navEl: $('review'),
  onView: ({ k }) => { if (cur && cur.done) { cur.view = k; renderMoves(); } } });
// Narrow layout (board above the panel, as on phones): a small "Next puzzle" in the row under the
// board once the puzzle is over, so you don't have to scroll down to the big one, with thumbs up and
// down beside it (as beside the big one): a vote is saved and the next puzzle starts. Shown whenever
// the big Next is (CSS shows the small row only in the narrow layout).
const THUMB = '<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#thumb"/></svg>';   // <symbol id="thumb"> in index.html
function voteButtons() {
  const wrap = document.createElement('span');
  wrap.className = 'vote';
  wrap.innerHTML = `<button type="button" class="vote-up" aria-label="Good puzzle: next" title="Good puzzle: next">${THUMB}</button>`
    + `<button type="button" class="vote-down" aria-label="Bad puzzle: next" title="Bad puzzle: next">${THUMB}</button>`;
  wrap.querySelector('.vote-up').onclick = () => votePuzzle(1);
  wrap.querySelector('.vote-down').onclick = () => votePuzzle(-1);
  return wrap;
}
{
  const row = document.createElement('span');
  row.className = 'an-next'; row.id = 'pz-next-row'; row.hidden = true;
  const mini = document.createElement('button');
  Object.assign(mini, { type: 'button', id: 'pz-next-mini', className: 'primary', textContent: 'Next puzzle' });
  mini.onclick = () => $('btn-next').click();
  row.append(voteButtons(), mini);
  $('pz-an').querySelector('.an-top').append(row);
  const big = voteButtons(); big.id = 'pz-vote'; big.hidden = true;
  $('btn-next').before(big);
  new MutationObserver(() => { row.hidden = big.hidden = $('btn-next').hidden; }).observe($('btn-next'), { attributes: true, attributeFilter: ['hidden'] });
}
function lookFor(el) {
  el.classList.remove('t-blue', 't-green', 't-grey');
  if (settings.board !== 'brown') el.classList.add('t-' + settings.board);
  el.classList.toggle('coords', settings.coords);
}
function applyBoardLook() { applyRatingsView(); applyInputPrefs(); document.body.classList.toggle('compact-moves', settings.moveRows === 'compact'); lookFor(boardEl); for (const id of ['eg-board', 'gm-board', 'pl-board', 'dr-board', 'rn-board']) { const el = document.getElementById(id); if (el) lookFor(el); } }

// ------------------------------------------------------------------ puzzles --
// The puzzles loaded so far (src/puzzlestore.js), by the pools they come from:
let PUZZLES = [];   // Visualisation tactics + Opening: the starter set and parts of vs, vl, os, ol
let BLIND = [];     // Blind tactics: its own pool (bt) since December 2026
let RUNS = [];      // Blind storm + streak: their own pool (br, no game info)
// The pools never share a puzzle, so playing blind never uses up a visualisation puzzle.
const puzzlesOf = (mode = trainMode) => (mode === 'blind' ? BLIND : PUZZLES);
/** What a mode loads: 'main' (starter set + visualisation/opening parts), 'bt' or 'br' (a blind pool). */
const kindOf = (mode = trainMode) => (mode === 'blind' ? 'bt' : mode === 'storm' || mode === 'streak' ? 'br' : 'main');
let cur = null;   // current puzzle state

// Opening mode: lens = the game lengths to pick from (plies from move 1, up to and including the
// blunder); null = any length up to 20.
// Only games that are clean from move 1 up to the blunder (no mistake by either side in Lichess's
// analysis): p.oc = 1 opening-only puzzle, 2 tactics puzzle that is also in the opening set
// (pipeline `openings` + `pack`). Older puzzle files without p.oc: the tactics window must reach move 1.
const wholeGameClean = (p) => p.ply <= OP_MAX && (p.oc !== undefined ? p.oc > 0 : (p.hlen === 0 || p.hlen >= p.ply));
// "Skip unusual openings" (Opening settings): p.bm = share of the game's rarest move among its
// first 6 plies, in hundredths of a percent (Lichess explorer, 1600–2500, blitz to classical).
// Puzzles without it (older puzzle files) always count.
const BOOK_STEPS = [[0, 'Off'], [50, '0.5%'], [100, '1%'], [200, '2%']];
const bookOk = (p) => !settings.bookMin || p.bm == null || p.bm >= settings.bookMin;
// Each mode has its own filters (its own settings panel): Tactics by hidden plies, middlegame share,
// difficulty, blunderer rating, side and themes; Blind tactics the same without hidden plies; Opening by
// game length (which also decides the side), unusual openings, the opening filter and difficulty.
// The settings keys of each mode's filters (Opening has no side, middlegame share or custom range).
const FK = {
  tactics: { themes: 'themes', open: 'tOpenFilter', bmin: 'bmin', bmax: 'bmax', info: 'tInfo', casual: 'tCasual',
    diff: 'diff', rmin: 'rmin', rmax: 'rmax', mg: 'mgShare', side: 'side' },
  opening: { themes: 'oThemes', open: 'openFilter', bmin: 'oBmin', bmax: 'oBmax', info: 'oInfo', casual: 'oCasual', diff: 'opDiff' },
  blind: { themes: 'bThemes', open: 'bOpenFilter', bmin: 'bBmin', bmax: 'bBmax', info: 'bInfo', casual: 'bCasual',
    diff: 'bDiff', rmin: 'bRmin', rmax: 'bRmax', side: 'bSide' },   // (no middlegame share: settings.bMix)
};
const fk = (mode = trainMode) => FK[mode] || FK.tactics;
// the keys behind the Tactics settings panel: Blind tactics' own while it is on, else Tactics'
const tk = () => fk(trainMode === 'blind' ? 'blind' : 'tactics');
const diffOf = (mode = trainMode) => settings[fk(mode).diff];
// Blind tactics: puzzles with at least two moves of yours (with one the pieces would never go) and the
// opponent's last move to show (src/runs.js eligible, as in Blind storm and streak)
const blindOk = runEligible;
// pool() goes through every puzzle (about 100,000), and one click in the settings asks for the same
// pool several times (counts, themes, the next puzzle), so the last few answers are kept, each under
// everything it depends on. Callers never change the list they get.
const poolCache = new Map();
const noCaches = (k, v) => (k.startsWith('_') ? undefined : v);
function pool(h = tacticsNs()[0], useRange = null, ignoreOpening = false, lens = opLengths(), mode = trainMode, ignoreThemes = false) {
  const opening = mode === 'opening', blind = mode === 'blind', k = fk(mode);
  if (useRange == null) useRange = !opening && settings[k.diff] === 'custom';
  const themes = ignoreThemes ? [] : settings[k.themes];
  const side = opening ? 'any' : settings[k.side];
  const bmin = settings[k.bmin], bmax = settings[k.bmax], of = ignoreOpening ? null : settings[k.open];
  const rmin = settings[k.rmin], rmax = settings[k.rmax];
  const src = puzzlesOf(mode);
  const key = JSON.stringify([src.length, mode === 'opening' || mode === 'blind' ? mode : 'tactics', opening ? [lens, settings.bookMin] : blind ? 0 : h,
    themes, side, bmin, bmax, of, of?.kind === 'rep' ? settings.rep : null, useRange ? [rmin, rmax] : null], noCaches);
  const hit = poolCache.get(key);
  if (hit) return hit;
  const sel = new Set(themes);
  const L = lens && new Set(lens);
  // Tactics never start from the initial position (a puzzle whose hidden moves reach back to move 1
  // at this number of hidden plies): those games belong to opening training.
  const out = src.filter((p) => (opening ? wholeGameClean(p) && bookOk(p) && p.ply >= OP_MIN && (!L || L.has(p.ply)) : blind ? blindOk(p) : p.hlen >= h && p.ply > h)
    && p.blundererRating >= bmin && p.blundererRating <= bmax
    && (side === 'any' || p.color === side)
    && (ignoreOpening || openingMatches(p, of, settings.rep))
    && (!sel.size || p.themes.some((t) => sel.has(t)))
    && (!useRange || (p.rating >= rmin && p.rating <= rmax)));
  if (poolCache.size >= 24) poolCache.clear();
  poolCache.set(key, out);
  return out;
}
// Everything but the opening filter (opening training: any length): what the counts in the
// opening picker are based on
const basePool = () => (trainMode === 'opening' ? pool(undefined, null, true, null) : pool(undefined, null, true));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// Tactics with a range: a random number of hidden plies from the range first, then a puzzle.
// A puzzle is "fresh" if it hasn't been played in the current round of its track (before a bin
// was ever played through: never played at all). Fresh puzzles come first, near the rating of
// each puzzle's own track. Blind tactics: fresh = not played in Blind tactics (in its current round);
// puzzles you never played anywhere come first.
// What a puzzle is picked from with the current settings: the pool (Tactics: for one hidden-ply number
// of the range, at random), which of them are fresh, and the target rating of each (null: custom range).
function candidates() {
  let N = null, P;
  const blind = trainMode === 'blind';
  if (trainMode === 'opening' || blind) P = pool();
  else {
    const Ns = tacticsNs().filter((n) => pool(n).length);
    if (!Ns.length) return null;
    N = pick(Ns); P = pool(N);
  }
  if (!P.length) return null;
  const rounds = new Map();
  const doneOn = (h) => { if (!rounds.has(h)) rounds.set(h, playedInRound(h)); return rounds.get(h); };
  const freshIn = (r, S = seen) => (p) => (r ? !r.has(p.id) : !S.has(p.id));
  // Opening: each length is a track of its own; Tactics: every puzzle here counts for N; Blind: one track
  const isFresh = trainMode === 'opening' ? (p) => freshIn(doneOn(String(trackOf(p, N))))(p)
    : blind ? freshIn(doneOn(BLIND_TRACK), seenB) : freshIn(doneOn(String(N)));
  const target = diffOf() === 'custom' ? null : (p) => ratingFor(trackOf(p, N)).r + Number(diffOf());
  return { P, N, isFresh, target };
}
function choosePuzzle() {
  const c = candidates();
  if (!c) return null;
  const { N, isFresh, target } = c;
  let { P } = c;
  const blind = trainMode === 'blind';
  const fresh = P.filter(isFresh);
  if (trainMode === 'opening') { if (fresh.length) P = fresh; }
  else {
    // Tactics: middlegame or endgame first (Tactics settings → Middlegame share), then a fresh
    // puzzle of that side; when that side has none left in the round, the other side fills in.
    // Blind tactics: a phase first (Blind tactics settings → Phase mix), then a fresh puzzle of it;
    // when it has none left in the round, the other phases fill in (the bigger share first).
    let tries;
    if (blind) {
      const { lo, hi } = settings.bMix, w = { o: lo, m: hi - lo, e: 100 - hi }, r = Math.random() * 100;
      const first = r < lo ? 'o' : r < hi ? 'm' : 'e';
      const order = [first, ...['m', 'e', 'o'].filter((x) => x !== first).sort((a, b) => w[b] - w[a])];
      const of = (arr, ph) => () => arr.filter((p) => p.ph === ph);
      tries = [...order.map((ph) => of(fresh, ph)), ...order.map((ph) => of(P, ph)), () => P];
    } else {
      const mg = Math.random() * 100 < settings[fk().mg];
      const side = (arr, m) => () => arr.filter((p) => p.eg !== m);
      tries = [side(fresh, mg), side(fresh, !mg), side(P, mg), () => P];
    }
    for (const take of tries) {
      const a = take();
      if (a.length) { P = a; break; }
    }
  }
  // Opening with several lengths (pairs, range): a random length first, so short and long
  // games alternate however many puzzles each length has
  if (trainMode === 'opening') { const L = pick([...new Set(P.map((p) => p.ply))]); P = P.filter((p) => p.ply === L); }
  // up to 10 hidden plies: puzzles of the 1–10 pool first (the deep ones stay for deep training);
  // each puzzle with its weight, so rare themes come at their real share (see est)
  const short = trainMode === 'tactics' && N <= 10;
  const choose = (arr) => { const s = short ? arr.filter((p) => p.hlen <= 10) : arr; return pickWeighted(s.length ? s : arr); };
  if (!target) return { p: choose(P), N };
  for (let w = 100; ; w += 100) {
    const near = P.filter((p) => Math.abs(p.rating - target(p)) <= w);
    if (near.length) return { p: choose(near), N };
  }
}

// Does a puzzle (state) still fit the current settings of its mode?
function fitsSettings(c) {
  if (trainMode === 'opening' || trainMode === 'blind') return pool().includes(c.p);
  return tacticsNs().includes(c.N) && pool(c.N).includes(c.p);
}

function startPuzzle(p, N = null) {
  const opening = trainMode === 'opening', blind = trainMode === 'blind';
  if (!opening && !blind) N = N ?? settings.plies;
  if (blind) N = null;
  let ch, sans;
  if (opening) { ch = new Chess(); sans = p.start; }
  else if (blind) {   // the Lichess puzzle: the position before the opponent's last move, then that move
    const seq = p.hlen ? p.hidden : p.start;
    ch = new Chess(p.hlen ? p.fen : START_FEN);
    for (let i = 0; i < seq.length - 1; i++) ch.move(seq[i]);
    sans = seq.slice(-1);
  } else {
    const hh = Math.min(N, p.hidden.length);
    ch = new Chess(p.fen);
    for (let i = 0; i < p.hidden.length - hh; i++) ch.move(p.hidden[i]);
    sans = p.hidden.slice(p.hidden.length - hh);
  }
  const h = sans.length;
  const startFen = ch.fen();
  const line = [];
  sans.forEach((san, i, arr) => {
    const m = ch.move(san);
    line.push({ san: m.san, from: m.from, to: m.to, fen: ch.fen(), color: m.color, kind: i === arr.length - 1 ? 'setup' : 'hidden' });
  });
  pzAn.close();
  pzInput.cancel();
  cur = { p, h, ch, startFen, line, step: 0, failed: false, rated: false, done: false, delta: null,
    view: null, t0: Date.now(), mode: trainMode, track: trackOf(p, N), N, result: null,
    shown: !blind, hidden: false };   // Blind tactics: the opponent's last move is on the board; the pieces are gone
  curByMode[trainMode] = cur;
  $('move-in').value = '';
  setFeedback('');
  $('btn-next').hidden = true;
  $('btn-solution').hidden = false;
  $('btn-solution').disabled = false;
  $('review').hidden = true;
  $('r-delta').textContent = '';
  cg.set({ orientation: p.color });
  drawPuzzle(false);
  syncBoards();
  renderStatus();
  renderMoves();
  renderInfo();
  renderRating();
  renderFilterNote();
  if (!settings.keypad) $('move-in').focus({ preventScroll: true });
  if (blind) { const me = cur; setTimeout(() => { if (cur === me && !me.shown) showSetup(); }, SETUP_MS); }
}
const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
// Blind tactics: the opponent's last move comes after a moment, so you see it played (as on Lichess).
// You can move before that: the move then simply shows at once.
const SETUP_MS = 400;
function showSetup() {
  cur.shown = true;
  drawPuzzle(true);
  renderMoves();
}

// What the board shows before the puzzle is finished.
const blindFen = () => (cur.mode === 'opening' && settings.opView === 'empty' ? '8/8/8/8/8/8/8/8' : cur.startFen);
// The board of the puzzle on, before it is finished. Visualisation tactics and Opening: the position
// it starts from, unchanged. Blind tactics: the real position, with the pieces hidden from your first
// move on; only the last move is marked, plus an arrow for the opponent's reply (the setting from
// Games, as in Blind storm and streak).
function drawPuzzle(animate = true) {
  const c = cur, hide = c.mode === 'blind' && c.hidden && !c.done;
  boardEl.classList.toggle('blind', hide);
  if (c.mode !== 'blind') {
    cg.set({ fen: blindFen(), lastMove: undefined, check: false, animation: { enabled: false } });
    cg.set({ animation: { enabled: true } });
    cg.setAutoShapes([]);
    return;
  }
  const last = c.shown ? c.line[c.line.length - 1] : null;
  cg.set({ fen: c.shown ? c.ch.fen() : c.startFen, lastMove: last ? [last.from, last.to] : undefined, check: false,
    animation: { enabled: animate } });
  cg.set({ animation: { enabled: true } });
  cg.setAutoShapes(hide && settings.oppArrow !== false && last && last.color !== c.p.color[0]
    ? [{ orig: last.from, dest: last.to, brush: 'paleBlue' }] : []);
}

function syncBoards() {
  const eg = currentTab === 'endgames', gm = currentTab === 'games', dr = currentTab === 'drills', mm = currentTab === 'memo';
  const rn = RUN_TABS.has(currentTab);
  const other = eg || gm || dr || mm || rn;
  const noBoard = !other && trainMode === 'opening' && settings.opView === 'none' && cur && !cur.done;
  $('eg-col').hidden = !eg; $('gm-col').hidden = !gm;
  $('dr-col').hidden = !(dr && drillsUI?.hasBoard());
  $('mm-col').hidden = !(mm && memoUI?.hasBoard());
  $('rn-col').hidden = !rn;
  $('pz-board').hidden = other || noBoard;
  $('pz-none').hidden = !noBoard;
  $('review').hidden = other || !(cur && cur.done);
  $('pz-an').classList.toggle('off', other);   // the puzzle's analysis stays with the puzzle board
}

function setTrainMode(m) {
  if (m === trainMode && cur) return;
  trainMode = m;
  pzAn.close();
  pzInput.cancel();
  boardEl.classList.remove('blind');   // (Blind tactics hides the pieces of this board)
  cur = curByMode[m];
  renderOpView();
  renderTuneGroups();
  if (!cur) { if (puzzlesOf().length) nextPuzzle(); return; }   // (else showTab loads them)
  // settings changed while on another tab: a puzzle not started yet that no longer fits is replaced
  if (!cur.rated && !cur.done && !fitsSettings(cur)) { nextPuzzle(); return; }
  // bring back where this mode was
  cg.set({ orientation: cur.p.color });
  if (cur.done) showPly(cur.view ?? cur.line.length);
  else { if (!cur.shown) cur.shown = true; drawPuzzle(false); }
  $('btn-next').hidden = !cur.done; $('btn-solution').hidden = cur.done;
  setFeedback(cur.result ? cur.result[0] : '', cur.result ? cur.result[1] : '');
  syncBoards(); renderStatus(); renderMoves(); renderInfo(); renderRating(); renderFilterNote();
}
function renderOpView() {
  for (const b of document.querySelectorAll('#op-view-seg button')) b.setAttribute('aria-pressed', String(b.dataset.v === settings.opView));
  if (trainMode !== 'opening' || !PUZZLES.length) return;
  // how many puzzles each game length has, with all the other filters applied
  // (with parts of the 11–20 ply pool still to load: estimates, each puzzle with its weight, see est)
  const per = new Array(OP_MAX + 1).fill(0), w = weightIn('opening');
  for (const p of pool(undefined, null, false, null)) per[Math.min(OP_MAX, p.ply)] += w(p);
  opCounts = per.map(Math.round);
  const stops = opStops(), range = settings.opRange.on;
  $('op-plies').max = stops.length - 1;
  $('op-plies').value = Math.max(0, stops.indexOf(settings.opBin));
  $('op-bin-pick').hidden = range; $('op-range-pick').hidden = !range;
  $('op-pairs-row').hidden = range;
  $('op-pairs').checked = settings.opPairs; $('op-range').checked = range;
  setDual('op', settings.opRange);
  showOpBin(settings.opBin);
}
// Custom range: one slider with two dots (pre = 'op' or 't'). The dots may pass each other; the
// range is always from the lower to the higher one.
function setDual(pre, r) { $(`${pre}-lo`).value = r.lo; $(`${pre}-hi`).value = r.hi; paintDual(pre); }
function readDual(pre) { const a = Number($(`${pre}-lo`).value), b = Number($(`${pre}-hi`).value); return { lo: Math.min(a, b), hi: Math.max(a, b) }; }
function paintDual(pre) {
  const el = $(`${pre}-lo`), min = Number(el.min), max = Number(el.max), { lo, hi } = readDual(pre);
  const at = (v) => `calc(${((v - min) / (max - min)) * 100}% + ${(0.5 - (v - min) / (max - min)) * 18}px)`;   // centre of a dot (18 px)
  const f = $(`${pre}-fill`);
  f.style.left = at(lo); f.style.width = `calc(${at(hi)} - ${at(lo)})`;
  $(`${pre}-range-val`).textContent = pre === 'op' ? `${lo}–${hi} plies` : pre === 'ph' ? `${lo}% opening · ${hi - lo}% middlegame · ${100 - hi}% endgame`
    : lo === hi ? `${lo} (${pliesText(lo)})` : `${lo}–${hi}`;
}
let opCounts = [];
// The length picker's label and count (b: the slider's stop while dragging, or the setting).
function showOpBin(b, preview = null) {
  const range = settings.opRange.on;
  const lens = range ? rangeOf(preview || settings.opRange, OP_MIN, OP_MAX) : opBinLengths(b);
  const n = lens.reduce((s, x) => s + (opCounts[x] || 0), 0);
  const about = lens.some((x) => x >= 11) && !store.complete('ol');
  $('op-plies-val').textContent = binLabel(b);
  const what = lens.length === 1 ? 'of this length' : `from ${lens[0]} to ${lens[lens.length - 1]} plies`;
  let txt = `${fmtEst({ n, about })} puzzle${n === 1 ? '' : 's'} ${what} with your filters`;
  // a single bin: how many are still to play in this round
  if (!range && !settings.opPairs && b === settings.opBin && PUZZLES.length) {
    const h = opTrack(settings.opView, b), since = roundStart(progress, h);
    const done = since ? playedSince(h, since) : seen;
    const left = est(pool().filter((p) => !done.has(p.id)), 'opening');
    const k = roundsOf(progress, h).length;
    if (n) txt += ` · ${fmtEst(left)} left in round ${k + 1}`;
  }
  $('op-count').textContent = txt;
}

// Thumbs up/down after a puzzle: saved with the results (progress.votes; in backups), then on to the next.
function votePuzzle(v) {
  if (!cur || !cur.done) return;
  const now = Date.now();
  (progress.votes ||= []).push({ u: newId(now), id: cur.p.id, v, t: now });
  saveProgress();
  $('btn-next').click();
}

function nextPuzzle() {
  if (!puzzlesOf().length) { ensurePuzzles(kindOf()); return; }   // (the next puzzle comes once they are in)
  const c = choosePuzzle();
  if (!c) {
    cur = null;
    // none in what is loaded: the next part of this mode's pools may have some
    const more = sourcesOf().find((p) => store.left(p));
    if (more) {
      $('status').textContent = 'Loading more puzzles…';
      $('moves').innerHTML = ''; $('info').innerHTML = ''; $('info').hidden = true;
      if (!refilling) refilling = store.more(more).then(() => { refilling = null; puzzlesAdded(); if (!cur) nextPuzzle(); }, (err) => { refilling = null; $('status').textContent = `Couldn't load more puzzles (${err.message}).`; });
      return;
    }
    const tip = trainMode === 'opening' ? 'Try another game length (or a custom range of lengths), or fewer filters.'
      : trainMode === 'blind' ? 'Try fewer filters.' : 'Try other hidden plies or fewer filters.';
    $('status').innerHTML = `No puzzles match your settings. ${tip} <a href="#" id="go-settings">Change settings</a>`;
    $('go-settings').onclick = (e) => { e.preventDefault(); setTune('train', true); };
    $('moves').innerHTML = ''; $('info').innerHTML = ''; $('info').hidden = true;
    return;
  }
  startPuzzle(c.p, c.N);
  refill();   // running low near your rating: the next part, in the background
}

// ------------------------------------------------------------- move input --

function submitMove(text) {
  if (!cur || cur.busy) return;
  if (cur.done) { if (!text.trim()) nextPuzzle(); return; }
  if (!text.trim()) return;
  const { syntax, cands, needPiece } = interpret(cur.ch, text);
  if (!syntax) {
    setFeedback('Use notation like Nxe5, exd5, O-O, e8=Q', '');
    $('move-in').select();
    return;
  }
  if (needPiece) {   // a promotion without the piece (and no automatic queen): ask, it's no miss
    setFeedback(`Which piece? Add it: ${needPiece}=Q, =N, =R or =B.`, '');
    $('move-in').select();
    return;
  }
  $('move-in').value = '';
  judge(cands, normalise(text));
}

// A move made on the board (dragged, or two clicks). It counts like a typed one, so an impossible
// move (no piece of yours on that square, or it can't go there) is a miss too. The message names
// the squares only, never the piece, so it tells nothing about the position.
function boardMove(mv) {
  if (!cur || cur.busy || cur.done) return;
  const m = resolveMove(cur.ch, mv);
  judge(m ? [m] : [], `${mv.from}–${mv.to}${mv.promotion ? '=' + mv.promotion.toUpperCase() : ''}`);
}

// cands: the legal moves the input could mean (none if it isn't legal); label: how to name it.
function judge(cands, label) {
  const { ch, p } = cur;
  if (!cur.shown) showSetup();
  const expected = new Chess(ch.fen()).move(p.solution[cur.step]);
  let played = cands.find((m) => sameMove(m, expected));
  let mateFinish = false;
  if (!played && cur.step === p.solution.length - 1) {
    // Like Lichess: any mate on the last move is accepted.
    played = cands.find((m) => { const t = new Chess(ch.fen()); t.move(m); return t.isCheckmate(); });
    mateFinish = !!played;
  }
  if (!played) {
    // Same message for illegal and wrong moves, so it reveals nothing about the position.
    setFeedback(`✗ ${label} isn't the move. Try again.`, 'bad');
    if (!cur.failed) { cur.failed = true; rate(false); }
    return;
  }
  const m = ch.move(played);
  cur.line.push({ san: m.san, from: m.from, to: m.to, fen: ch.fen(), color: m.color, kind: 'mine' });
  cur.step++;
  if (mateFinish || cur.step >= p.solution.length) { finish(true); return; }
  setFeedback('✓ Best move! Keep going…', 'good');
  if (cur.mode === 'blind') {
    // the pieces go, and the reply comes at once (no wait, so no move of yours gets lost: as in Blind storm)
    cur.hidden = true;
    const r = ch.move(p.solution[cur.step]);
    cur.line.push({ san: r.san, from: r.from, to: r.to, fen: ch.fen(), color: r.color, kind: 'reply' });
    cur.step++;
    drawPuzzle(true);
    renderMoves();
    renderStatus();
    return;
  }
  cur.busy = true;
  renderMoves();
  const me = cur;   // "Show solution" or another mode within these 350 ms must not get this reply
  setTimeout(() => {
    me.busy = false;
    if (me.done) return;
    const r = ch.move(p.solution[me.step]);
    me.line.push({ san: r.san, from: r.from, to: r.to, fen: ch.fen(), color: r.color, kind: 'reply' });
    me.step++;
    if (cur !== me) return;
    renderMoves();
    renderStatus();
  }, 350);
}

function showSolution() {
  if (!cur || cur.done) return;
  if (!cur.failed) { cur.failed = true; rate(false); }
  const { ch, p } = cur;
  while (cur.step < p.solution.length) {
    const m = ch.move(p.solution[cur.step]);
    cur.line.push({ san: m.san, from: m.from, to: m.to, fen: ch.fen(), color: m.color,
      kind: m.color === p.color[0] ? 'shown' : 'reply' });
    cur.step++;
  }
  finish(false);
}

function finish(solved) {
  cur.done = true;
  cur.shown = true;
  pzInput.cancel();
  boardEl.classList.remove('blind');
  if (!cur.failed) rate(true);
  $('btn-next').hidden = false;
  $('btn-solution').hidden = true;
  $('review').hidden = false;
  cur.result = solved && !cur.failed ? ['Puzzle solved!', 'good'] : solved ? ['Solved, with a mistake on the way.', 'bad'] : ['Here is the solution.', 'bad'];
  setFeedback(...cur.result);
  // Solved: the final position. Shown solution: the first solution move you hadn't played (the
  // puzzle's first move if you gave up straight away); step on with ▶ for the rest.
  const firstShown = cur.line.findIndex((m) => m.kind === 'shown');
  showPly(solved || firstShown < 0 ? cur.line.length : firstShown + 1);
  syncBoards();
  renderStatus();
  renderInfo();
  $('btn-next').focus({ preventScroll: true });
  checkRound();
}

// ------------------------------------------------------------ rounds --
// A bin (one length in Opening, or one number of hidden plies in Tactics) is played
// through once every puzzle of it, with the current filters, has been played in this round. Then
// a popup, and the bin starts over: each of its puzzles is rated once more (progress-model.js).
function checkRound() {
  const h = binTrack();
  if (h == null || !cur || String(cur.track) !== String(h)) return;
  const P = trainMode === 'opening' || trainMode === 'blind' ? pool() : pool(cur.N);
  if (!P.length) return;
  // with parts still to load, the bin is only played through if those can't hold any of it
  if (est(P).n > P.length) return;
  const since = roundStart(progress, h);
  const done = since ? playedSince(h, since) : seenFor(h);
  if (!P.every((p) => done.has(p.id))) return;
  const now = Date.now(), r = ratingFor(h);
  const att = progress.attempts.filter((a) => String(a.h) === String(h) && a.t > since && a.d != null);
  const rec = { u: newId(now), t: now, h, size: P.length, r: Math.round(r.r), prov: provisional(r) || undefined,
    n: att.length, w: att.filter((a) => a.ok).length };
  progress.rounds.push(rec);
  saveProgress();
  renderOpView();
  showRoundPop(h);
}
const pctOf = (x) => (x.n ? `${Math.round((100 * x.w) / x.n)}%` : '—');
function showRoundPop(h) {
  const list = roundsOf(progress, h), k = list.length, x = list[k - 1];
  const where = trainMode === 'opening' ? trackLabel(h).replace(/^Opening · /, 'Opening, ') : isBlindTrack(h) ? 'Blind tactics'
    : `Visualisation tactics, ${h} hidden plies`;
  let title, text;
  if (ratingsOff()) {   // the same news without the ratings
    title = k === 1 ? 'Bin complete!' : `Round ${k} complete!`;
    text = k === 1 ? `You've played all ${x.size.toLocaleString()} puzzles of ${where}, solved first try: ${pctOf(x)}. `
      + 'The bin now starts over in a new random order. Finish it again to compare.'
      : `${where}: round ${k - 1} ${pctOf(list[k - 2])} solved first try, round ${k} ${pctOf(x)}. The bin starts over again in a new random order.`;
  } else if (k === 1) {
    title = 'Bin complete!';
    text = `You've played all ${x.size.toLocaleString()} puzzles of ${where}. Your rating there: ${x.r}${x.prov ? '?' : ''}, `
      + `solved first try: ${pctOf(x)}. The bin now starts over in a new random order, and each puzzle counts for your rating once more. `
      + `Finish it again to see how your rating compares with this round.`;
  } else {
    const p = list[k - 2], d = x.r - p.r;
    title = `Round ${k} complete!`;
    text = `${where}: round ${k - 1} ended at ${p.r}${p.prov ? '?' : ''} (${pctOf(p)} first try), round ${k} at ${x.r}${x.prov ? '?' : ''} `
      + `(${pctOf(x)} first try): ${d >= 0 ? '+' : '−'}${Math.abs(d)}. The bin starts over again in a new random order.`;
  }
  $('round-pop-title').textContent = title;
  $('round-pop-text').textContent = text;
  $('round-pop-card').className = 'pop-card good';
  $('round-pop').hidden = false;
  $('round-pop-go').textContent = `Start round ${k + 1}`;
  $('round-pop-go').focus({ preventScroll: true });
}
function hideRoundPop() { $('round-pop').hidden = true; }

// ------------------------------------------------------------------- rating --
// Casual (the mode's setting, as it is when the result comes): saved as played (c: 1), never rated.
function rate(win) {
  if (cur.rated) return;
  cur.rated = true;
  const h = cur.track;
  cur.casual = !!settings[fk(cur.mode).casual];
  const first = !cur.casual && isRated(progress, { id: cur.p.id, h, t: Date.now() }, seenFor(h), playedSince);
  seenFor(h).add(cur.p.id);
  const before = ratingFor(h);
  let delta = 0;
  const now = Date.now(), prd = cur.p.rd || PUZZLE_RD;
  if (first) {
    const after = glicko2(before, { r: cur.p.rating, rd: prd }, win ? 1 : 0);
    delta = Math.round(after.r) - Math.round(before.r);
    const n = before.n + 1, w = before.w + (win ? 1 : 0);
    const best = provisional(after) ? before.best : Math.max(before.best ?? 0, Math.round(after.r));
    progress.ratings[h] = { ...after, n, w, best, hist: [...before.hist, [now, Math.round(after.r), Math.round(after.rd)]] };
  }
  progress.attempts.push({ u: newId(now), id: cur.p.id, h, ok: win, t: now, d: first ? delta : null, pr: cur.p.rating, prd, th: cur.p.themes,
    ...(cur.casual ? { c: 1 } : {}) });
  saveProgress();
  played(cur.mode, cur.p.rating, win);   // the anonymous usage count (src/counter.js)
  cur.delta = first ? delta : null;
  renderRating();
}

// ------------------------------------------------------------------- render --
function setFeedback(text, cls = '') { const f = $('feedback'); f.textContent = text; f.className = 'feedback ' + cls; }

function renderRating() {
  const k = cur?.track ?? trackKey();
  const r = ratingFor(k);
  // on the Opening tab the strip needn't say "Opening" or the board view (both are plain to see)
  const casual = !!settings[fk().casual];
  $('r-plies').textContent = (trainMode === 'opening' ? trackLabel(k).replace(/^Opening · .* · /, '') : trackLabel(k)) + (casual ? ' · casual' : '');
  $('r-val').textContent = fmtRating(r);
  const d = $('r-delta');
  if (cur && cur.delta != null) {
    d.textContent = (cur.delta >= 0 ? '+' : '−') + Math.abs(cur.delta);
    d.className = 'delta ' + (cur.delta >= 0 ? 'up' : 'down');
  } else if (cur && cur.rated) { d.textContent = cur.casual ? 'casual' : 'replay, unrated'; d.className = 'delta'; }
}

// What the current mode's filters are, with a Clear button, while solving (below the moves) and only
// with game info switched on. In the settings each filter shows its own choice where you pick it.
function renderFilterNote() {
  const parts = [], opening = trainMode === 'opening', k = fk();
  if (settings[k.themes].length) parts.push(settings[k.themes].map(themeName).join(', '));
  if (settings[k.open]) parts.push(describeFilter(settings[k.open], settings.rep));
  if (!opening && settings[k.side] !== 'any') parts.push(`solving as ${settings[k.side]}`);
  const clear = () => {
    settings[k.themes] = []; settings[k.open] = null;
    if (!opening) settings[k.side] = 'any';
    changed(true);
  };
  // a small tag in the top strip whenever a theme or opening filter is on (it names only the kind of
  // filter, so it gives nothing away while solving); a tap opens the settings at that filter
  const kinds = [settings[k.themes].length && 'themes', settings[k.open] && 'opening'].filter(Boolean);
  const tag = $('filt-tag');
  tag.hidden = !kinds.length;
  $('filt-tag-text').textContent = kinds.join(' + ');
  tag.setAttribute('aria-label', `Filter on: ${kinds.join(' and ')}. Open the settings`);
  tag.title = 'Filter on: tap to see or change it';
  const n = $('filter-note');
  n.hidden = !parts.length || !infoOn();
  if (n.hidden) { n.innerHTML = ''; return; }
  n.innerHTML = `<span>Filter: ${esc(parts.join(' · '))}</span><button type="button">Clear</button>`;
  n.querySelector('button').onclick = clear;
}

// No instructions while you solve (the board, the moves and the move box say it all): only the move
// box names the side to play.
function renderStatus() {
  if (!cur) return;
  $('status').textContent = '';
  const name = cur.p.color === 'white' ? 'White' : 'Black';
  $('move-in').placeholder = cur.done ? 'Enter: next puzzle' : `${name} to move, e.g. Nxe5`;
}

function renderMoves() {
  const { startFen } = cur, line = cur.shown ? cur.line : [];   // (Blind tactics: once the opponent's move is played)
  const [, turn, , , , full] = startFen.split(' ');
  let num = Number(full), html = '', i = 0, plyIdx = 1;
  const cell = (mv, idx) => {
    const cls = ['m', mv.kind, cur.done ? 'click' : '', cur.done && cur.view === idx ? 'cur' : ''].join(' ');
    return `<span class="${cls}" data-i="${idx}">${esc(mv.san)}</span>`;
  };
  if (turn === 'b' && line.length) {
    html += `<li><span class="n">${num}.</span><span class="m muted">…</span>${cell(line[0], 1)}</li>`;
    i = 1; plyIdx = 2; num++;
  }
  for (; i < line.length; i += 2, num++, plyIdx += 2) {
    html += `<li><span class="n">${num}.</span>${cell(line[i], plyIdx)}${line[i + 1] ? cell(line[i + 1], plyIdx + 1) : '<span></span>'}</li>`;
  }
  $('moves').innerHTML = html;
}

// Game info while solving is a setting of each mode (off by default); once the puzzle is over,
// the puzzle itself (rating, themes, links to Lichess) is always shown.
const infoOn = () => !!settings[fk().info];
function renderInfo() {
  const p = cur.p, done = cur.done;
  $('info').hidden = !done && !infoOn();
  if ($('info').hidden) { $('info').innerHTML = ''; return; }
  const blunderer = p.color === 'white' ? 'Black' : 'White';
  const speed = p.speed ? `${p.speed[0].toUpperCase()}${p.speed.slice(1)} ${esc(p.clock)}` : '';
  let rows = `<dt>Game</dt><dd>${esc(speed)}${p.date ? ' · ' + esc(p.date) : ''}</dd>
    <dt>Players</dt><dd>${blunderer} (blundered) ${p.blundererRating} · ${p.color === 'white' ? 'White' : 'Black'} ${p.solverRating}</dd>
    <dt>Opening</dt><dd>${esc(p.opening || '—')}</dd>`;
  if (done) {
    rows = `<dt>Puzzle</dt><dd><a href="https://lichess.org/training/${encodeURIComponent(p.id)}" target="_blank" rel="noopener noreferrer">#${esc(p.id)}</a>${ratingsOff() ? '' : ` · rating ${p.rating}`} · ${p.popularity}% liked · ${p.plays.toLocaleString()} plays</dd>`
      + rows
      + `<dt>Source</dt><dd><a href="https://lichess.org/${encodeURIComponent(p.game)}/${p.color}#${p.ply}" target="_blank" rel="noopener noreferrer">View game on Lichess</a></dd>
      <dt>Themes</dt><dd class="themes">${p.themes.map((t) => `<span class="tag">${esc(themeName(t))}</span>`).join('')}</dd>`;
  } else {
    rows += `<dt>Puzzle</dt><dd class="muted">${ratingsOff() ? 'Themes appear' : 'Rating and themes appear'} once you finish.</dd>`;
  }
  $('info').innerHTML = `<dl>${rows}</dl>`;
}

// Review: ply 0 = shown position, ply k = after the k-th listed move.
// The board is then an analysis board: other moves can be tried from any position.
function showPly(k) {
  if (!cur || !cur.done) return;
  k = Math.max(0, Math.min(cur.line.length, k));
  if (!pzAn.active) pzAn.open({ startFen: cur.startFen, sans: cur.line.map((m) => m.san), k, orientation: cur.p.color });
  else pzAn.goto(k);
}

// ---------------------------------------------------------------- settings --
const mgText = (v) => `${v}% middlegame`;
const pliesText = (n) => (n % 2 ? `${Math.floor(n / 2)}½ moves each` : `${n / 2} move${n === 2 ? '' : 's'} each`);
const sideSeg = (v) => [['any', 'Either'], ['white', 'White'], ['black', 'Black']]
  .map(([k, l]) => `<button type="button" data-v="${k}" aria-pressed="${k === v}">${l}</button>`).join('');
function renderSettings() { renderGeneral(); renderTacticsSettings(); renderOpeningSettings(); renderModeFilters(); renderCount(); }
// Settings tab: board, input, Stockfish lines, privacy (backup has its own render)
function renderGeneral() {
  $('guide-msg').textContent = ''; $('guide-msg').className = 'feedback';
  $('set-coords').checked = settings.coords;
  $('set-moverows').value = settings.moveRows || 'pairs';
  $('set-lines').value = settings.engineLines || 1; $('set-lines-val').textContent = settings.engineLines || 1;
  $('set-keypad').checked = settings.keypad;
  $('set-drag').checked = !!settings.dragMoves;
  $('set-click').checked = !!settings.clickMoves;
  $('set-offline').checked = !!settings.offline;
  $('set-arrows').checked = !!settings.drawArrows;
  $('set-autoq').checked = !!settings.autoQueen;
  $('set-noratings').checked = !!settings.hideRatings;
  $('set-board').innerHTML = Object.entries(SQUARES).map(([k, [l, d]]) =>
    `<button type="button" class="sw" data-v="${k}" aria-pressed="${k === settings.board}" aria-label="${k}"><span style="background:linear-gradient(135deg,${l} 50%,${d} 50%)"></span></button>`).join('');
}
// Opening settings (behind the icon in the Opening section); the game length picker is renderOpView
function renderOpeningSettings() {
  renderBookSetting();
  $('op-diff').value = settings.opDiff;
}
// The filters both modes have, each mode with its own choice: blunderer rating, themes (with
// counts in the mode's pool), openings, game info.
function renderModeFilters() {
  const k = fk();
  const casual = !!settings[k.casual];
  for (const b of $('set-rated').querySelectorAll('button')) b.setAttribute('aria-pressed', String((b.dataset.v === 'casual') === casual));
  $('rated-note').textContent = casual ? 'Casual: your rating stays as it is. The puzzles still count as played, so they won\'t be rated later.'
    : 'Rated: your results count for your rating.';
  $('set-bmin').value = settings[k.bmin]; $('set-bmax').value = settings[k.bmax];
  $('set-info').checked = !!settings[k.info];
  const th = new Map();
  const w = complete(trainMode) ? () => 1 : weightIn(trainMode);   // estimates while parts are to load (see est)
  for (const p of pool(undefined, null, false, undefined, trainMode, true)) { const x = w(p); for (const t of p.themes) th.set(t, (th.get(t) || 0) + x); }
  for (const [t, n] of th) th.set(t, Math.round(n));
  const sel = new Set(settings[k.themes]);
  for (const t of sel) if (!th.has(t)) th.set(t, 0);
  $('set-themes').innerHTML = [...th].sort((a, b) => themeName(a[0]).localeCompare(themeName(b[0])))
    .map(([t, n]) => `<button type="button" data-v="${esc(t)}" aria-pressed="${sel.has(t)}">${esc(themeName(t))}<small>${n}</small></button>`).join('');
  $('theme-note').textContent = sel.size ? `${sel.size} selected` : 'all themes';
  // the chosen themes, with Clear, right above the chips (like "Training on: …" for openings)
  $('theme-active').innerHTML = sel.size
    ? `<span>Training on: <b>${esc([...sel].map(themeName).join(', '))}</b></span><button type="button" data-act="clear-themes">Clear</button>`
    : '<span class="muted">Training on: all puzzle themes</span>';
  $('open-note').textContent = settings[k.open] ? describeFilter(settings[k.open], settings.rep) : 'any opening';
  openingsUI?.render();
  renderFilterNote();
}
// "Settings · 1,234 puzzles" at the top while the settings are open: changes with every choice.
function renderCount() {
  if (!puzzlesOf().length) return;
  const e = est(pool());
  $('ss-count-train').textContent = `· ${fmtEst(e)} puzzle${e.n === 1 ? '' : 's'}`;
}
// Tactics settings (behind the icon in the Tactics section); Blind tactics has the same panel without
// the hidden plies, with its own choices (tk())
function renderTacticsSettings() {
  const k = tk(), m = trainMode === 'blind' ? 'blind' : 'tactics';
  $('ss-plies').hidden = m === 'blind';
  $('set-plies').value = settings.plies;
  $('set-plies-val').textContent = `${settings.plies} (${pliesText(settings.plies)})`;
  const tr = settings.tRange.on;
  $('t-bin-pick').hidden = tr; $('t-range-pick').hidden = !tr; $('set-trange').checked = tr;
  setDual('t', settings.tRange);
  $('set-diff').value = settings[k.diff];
  $('custom-range').hidden = settings[k.diff] !== 'custom';
  $('set-rmin').value = settings[k.rmin]; $('set-rmax').value = settings[k.rmax];
  const blind = m === 'blind';
  $('mg-row').hidden = blind; $('ph-row').hidden = !blind;
  $('mg-note-text').textContent = blind
    ? 'Opening up to the left dot, middlegame between the dots, endgame from the right one (Lichess\'s own phase tags). When a phase has no new puzzles left, the others fill in.'
    : 'The rest are endgames. Puzzles from the opening phase count as middlegame. When one side has no new puzzles left, the other side fills in.';
  if (blind) setDual('ph', settings.bMix);
  else { $('set-mg').value = settings[k.mg]; $('set-mg-val').textContent = mgText(settings[k.mg]); }
  $('set-side').innerHTML = sideSeg(settings[k.side]);
  const P = pool(undefined, null, false, undefined, m);
  if (blind) {
    const [op, mid, end] = ['o', 'm', 'e'].map((x) => fmtEst(est(P.filter((p) => p.ph === x), m)));
    $('pool-count').textContent = `Now: ${op} opening, ${mid} middlegame, ${end} endgame.`;
  } else {
    const mid = est(P.filter((p) => !p.eg), m), end = est(P.filter((p) => p.eg), m);
    $('pool-count').textContent = `Now: ${fmtEst(mid)} middlegame, ${fmtEst(end)} endgame.`;
  }
}

// opening games, and how many of them pass the unusual-openings setting (counted once per setting)
const bookMemo = new Map();
function bookCounts() {
  const k = `${PUZZLES.length}|${settings.bookMin}`;
  if (!bookMemo.has(k)) { const all = PUZZLES.filter(wholeGameClean); bookMemo.set(k, { all, n: all.filter(bookOk).length, est: est(all, 'opening', store.complete('ol')), estOk: est(all.filter(bookOk), 'opening', store.complete('ol')) }); }
  return bookMemo.get(k);
}
function renderBookSetting() {
  $('set-book').innerHTML = BOOK_STEPS.map(([v, l]) =>
    `<button type="button" data-v="${v}" aria-pressed="${v === settings.bookMin}">${l}</button>`).join('');
  const { all, est: e, estOk } = bookCounts();
  const pct = (settings.bookMin / 100).toLocaleString();
  $('book-note').textContent = settings.bookMin
    ? `Opening training leaves out games in which one of the first 3 moves on either side is chosen in fewer than ${pct}% of Lichess games from that position (players rated 1600–2500, blitz to classical).`
      + (all.length ? ` ${fmtEst(estOk)} of ${fmtEst(e)} opening games.` : '')
    : `Opening training shows every game, however unusual its first moves.`
      + (all.length ? ` ${fmtEst(e)} opening games.` : '');
}

function changed(restartIfFresh) {
  saveSettings();
  renderOpView();
  renderFilterNote();
  renderSettings();
  renderRating();
  applyBoardLook();
  applyKeypad();
  if (!cur && puzzlesOf().length) { nextPuzzle(); return; }
  if (restartIfFresh && cur && !cur.rated && !cur.done) {
    if (fitsSettings(cur)) startPuzzle(cur.p, cur.N);
    else nextPuzzle();
  }
}

function bindSettings() {
  $('set-plies').oninput = (e) => { $('set-plies-val').textContent = `${e.target.value} (${pliesText(Number(e.target.value))})`; };
  $('set-plies').onchange = (e) => { settings.plies = Number(e.target.value); changed(true); };
  $('set-trange').onchange = (e) => { settings.tRange = { ...settings.tRange, on: e.target.checked }; changed(true); };
  for (const k of ['lo', 'hi']) {
    $(`t-${k}`).oninput = () => paintDual('t');
    $(`t-${k}`).onchange = () => { settings.tRange = { ...settings.tRange, ...readDual('t') }; changed(true); };
  }
  $('set-diff').onchange = (e) => { settings[tk().diff] = e.target.value; changed(false); };
  const num = (id, key) => { $(id).onchange = (e) => { const v = Number(e.target.value); if (Number.isFinite(v)) settings[tk()[key]] = v; changed(false); }; };
  num('set-rmin', 'rmin'); num('set-rmax', 'rmax');
  for (const [id, f] of [['set-bmin', 'bmin'], ['set-bmax', 'bmax']]) {
    $(id).onchange = (e) => { const v = Number(e.target.value); if (Number.isFinite(v)) settings[fk()[f]] = v; changed(true); };
  }
  $('set-mg').oninput = (e) => { $('set-mg-val').textContent = mgText(e.target.value); };
  $('set-mg').onchange = (e) => { settings[tk().mg] = Number(e.target.value); changed(false); };
  for (const k of ['lo', 'hi']) {   // Blind tactics: phase mix
    $(`ph-${k}`).oninput = () => paintDual('ph');
    $(`ph-${k}`).onchange = () => { settings.bMix = readDual('ph'); changed(false); };
  }
  $('set-side').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; settings[tk().side] = b.dataset.v; changed(true); };
  $('op-diff').onchange = (e) => { settings.opDiff = e.target.value; changed(false); };
  $('set-rated').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; settings[fk().casual] = b.dataset.v === 'casual'; changed(false); };
  $('set-info').onchange = (e) => { settings[fk().info] = e.target.checked; saveSettings(); renderFilterNote(); if (cur) renderInfo(); };
  $('set-book').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; settings.bookMin = Number(b.dataset.v); changed(true); };
  $('theme-active').onclick = (e) => { if (e.target.closest('[data-act=clear-themes]')) { settings[fk().themes] = []; changed(true); } };
  $('set-themes').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const t = b.dataset.v, k = fk().themes, s = new Set(settings[k]);
    s.has(t) ? s.delete(t) : s.add(t);
    settings[k] = [...s]; changed(true);
  };
  $('set-board').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; settings.board = b.dataset.v; changed(false); };
  $('set-coords').onchange = (e) => { settings.coords = e.target.checked; changed(false); };
  $('set-moverows').onchange = (e) => { settings.moveRows = e.target.value; saveSettings(); applyBoardLook(); };
  $('set-lines').oninput = (e) => { $('set-lines-val').textContent = e.target.value; };
  $('set-lines').onchange = (e) => { settings.engineLines = Number(e.target.value); saveSettings(); document.dispatchEvent(new Event('vc:engine')); };
  $('set-keypad').onchange = (e) => { settings.keypad = e.target.checked; settings.keypadSet = true; changed(false); };
  $('set-drag').onchange = (e) => {
    settings.dragMoves = e.target.checked; saveSettings(); applyInputPrefs();
    // touch screens, once: with dragging on the board doesn't scroll, and a swipe on it is a move
    if (e.target.checked && !settings.dragWarned && matchMedia('(pointer: coarse)').matches) {
      settings.dragWarned = true; saveSettings();
      $('drag-pop').hidden = false; $('drag-pop-ok').focus({ preventScroll: true });
    }
  };
  const hideDragPop = () => { $('drag-pop').hidden = true; };
  $('drag-pop-ok').onclick = hideDragPop;
  $('drag-pop-x').onclick = hideDragPop;
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('drag-pop').hidden) { e.preventDefault(); e.stopPropagation(); hideDragPop(); } }, true);
  $('set-click').onchange = (e) => { settings.clickMoves = e.target.checked; saveSettings(); applyInputPrefs(); };
  $('set-arrows').onchange = (e) => { settings.drawArrows = e.target.checked; saveSettings(); applyInputPrefs(); };
  $('set-autoq').onchange = (e) => { settings.autoQueen = e.target.checked; saveSettings(); applyInputPrefs(); };
  $('set-offline').onchange = (e) => { settings.offline = net.offline = e.target.checked; saveSettings(); };
  $('set-noratings').onchange = (e) => { settings.hideRatings = e.target.checked; saveSettings(); applyRatingsView(); };
  // the texts that name a rating are written again (the elements marked .rt only need the CSS)
  document.addEventListener('vc:ratings', () => { renderRating(); if (cur) renderInfo(); if (currentTab === 'stats') renderStats(); });
}

// ------------------------------------------------------------------ keypad --
// One on-screen keypad per move box (tactics/openings, endgames, games vs Maia). With the keypad on,
// the box gets inputmode="none" so phones don't open their own keyboard. "Play" submits the box's
// form, so each section handles the move exactly as if Enter was pressed. A keypad after a hidden
// form is hidden too (CSS). In the puzzle and storm/streak boxes the buttons (Show solution, Next
// puzzle…) come before the keypad, so phones see them without scrolling.
const KEYPADS = [['keypad', 'move-in'], ['eg-keypad', 'eg-move'], ['pl-keypad', 'pl-move'], ['gm-keypad', 'gm-move'], ['rn-keypad', 'rn-move']];
function applyKeypad() {
  for (const [kid, iid] of KEYPADS) {
    const k = $(kid), inp = $(iid);
    if (!k || !inp) continue;
    k.hidden = !settings.keypad;
    inp.setAttribute('inputmode', settings.keypad ? 'none' : 'text');
    if (!settings.keypad || k.childElementCount) continue;
    const piece = (l, s) => `<button type="button" class="pc" data-k="${l}" aria-label="${l}">${s}</button>`;
    k.innerHTML = piece('K', '♔') + piece('Q', '♕') + piece('R', '♖') + piece('B', '♗') + piece('N', '♘')
      + `<button type="button" data-k="x">x</button><button type="button" data-k="=">=</button><button type="button" data-k="back" aria-label="Delete">⌫</button>`
      + 'abcdefgh'.split('').map((c) => `<button type="button" data-k="${c}">${c}</button>`).join('')
      + '12345678'.split('').map((c) => `<button type="button" data-k="${c}">${c}</button>`).join('')
      + `<button type="button" class="wide2" data-k="O-O">O-O</button><button type="button" class="wide2" data-k="O-O-O">O-O-O</button>`
      + `<button type="button" class="wide2" data-k="clear">Clear</button><button type="button" class="wide2 go" data-k="go">Play ⏎</button>`;
    k.onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const v = b.dataset.k;
      if (v === 'back') inp.value = inp.value.slice(0, -1);
      else if (v === 'clear') inp.value = '';
      else if (v === 'go') inp.form?.querySelector('[type=submit]')?.click();
      else if (v === 'O-O' || v === 'O-O-O') inp.value = v;
      else inp.value += v;
    };
  }
}

// ------------------------------------------------------------------- stats --
// Three sections: Tactics (Visualisation tactics: one rating per number of hidden plies, and Blind
// tactics), Openings (per game length) and games vs Maia (per time control). Lines go from blue
// (short / fast) to red (long / slow); Blind tactics is green (BLIND_COLOR). Openings and Maia show one view at a time: on opening the Stats tab, the view
// used most in the last 3 days (else the one used last).
// neighbours alternate darker / lighter so that 11 and 12 plies can be told apart
const ramp = (t, alt = 0) => `hsl(${Math.round(220 + 140 * Math.max(0, Math.min(1, t)))} 75% ${alt % 2 ? 60 : 43}%)`;
const GREY = '#888';
// Blind tactics' line among the blue-to-red ones: a green that stays apart from all of them, also for
// red-green colour blindness (OKLab ΔE ≥ 8.8, checked), with 3:1 contrast on the light and dark boxes
const BLIND_COLOR = '#2f9e44';
const stView = { op: null, pl: null };
function mostUsedView(items, fallback) {
  const since = Date.now() - 3 * 864e5, n = {};
  let last = null;
  for (const x of items) { if (x.t > since) n[x.view] = (n[x.view] || 0) + 1; if (!last || x.t > last.t) last = x; }
  const top = Object.entries(n).sort((a, b) => b[1] - a[1])[0];
  return top ? top[0] : last ? last.view : fallback;
}
function initStatsViews() {
  stView.op = mostUsedView(progress.attempts.filter((a) => String(a.h).startsWith('o:')).map((a) => ({ t: a.t, view: String(a.h).split(':')[1] })), settings.opView);
  stView.pl = mostUsedView(progress.maia?.games || [], settings.pl?.view || 'blind');
  if (!OP_VIEWS[stView.op]) stView.op = 'board';
  if (![...PLAY_VIEWS.map(([v]) => v), 'board'].includes(stView.pl)) stView.pl = 'blind';
}
// cells: rating, count, % solved or score, best; the rating and the best are hidden with the ratings (.rt)
const rowHtml = (label, x, cur, cells) => `<tr class="${cur ? 'cur' : ''}"><td>${esc(label)}</td>${cells.map((c, i) => `<td${i === 0 || i === 3 ? ' class="rt"' : ''}>${c}</td>`).join('')}</tr>`;
const ratingCells = (x) => [fmtRating(x), x.n, x.n ? Math.round(100 * x.w / x.n) + '%' : '—', x.best ?? '—'];
// Stats → Overview, at the top: today at a glance, the ratings you played in the last 7 days with
// how much each moved, and the high scores of the drills you played last. The boxes below have the rest.
function renderOverview() {
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const today = day.getTime(), week = Date.now() - 7 * 864e5;
  const p = progress, games = p.maia?.games || [];
  const since = (list, t) => list.filter((x) => x.t >= t);
  // today
  const att = since(p.attempts, today), solved = att.filter((a) => a.ok).length;
  const eg = since(p.endgames || [], today).length, mg = since(games, today).length, runs = since(p.drills || [], today).length;
  const mm = since(p.memo || [], today).length, pz = since(p.pzruns || [], today).length;
  const todayTxt = [att.length ? `${plural(att.length, 'puzzle')}, ${solved.toLocaleString()} solved` : 'no puzzles yet',
    eg && plural(eg, 'endgame'), mg && `${plural(mg, 'game')} vs Maia`, runs && plural(runs, 'drill run'), pz && plural(pz, 'storm or streak run'), mm && `${plural(mm, 'game')} from memory`].filter(Boolean).join(' · ');
  // ratings played in the last 7 days (the most played first), each with its change in those 7 days
  const moved = [];
  const n = new Map();
  for (const a of p.attempts) if (a.t >= week) n.set(String(a.h), (n.get(String(a.h)) || 0) + 1);
  for (const [k, c] of n) {
    const r = p.ratings[k];
    if (!r) continue;
    let was = NEW_RATING.r;
    for (const [t, v] of r.hist || []) { if (t < week) was = v; else break; }
    const [o, view, len] = k.split(':');
    const label = o === 'o' ? `Opening ${len === 'w' ? 'warm-up' : len ? `${len} plies` : 'mixed'}${view !== 'board' ? `, ${OP_VIEWS[view] || view}` : ''}`
      : isBlindTrack(k) ? 'Blind tactics' : `Visualisation tactics, ${k} plies`;
    moved.push({ c, label, now: fmtRating(r), d: Math.round(r.r) - Math.round(was) });
  }
  const mByView = new Map();
  for (const g of games) if (g.rated && !g.tc && g.t >= week) { const x = mByView.get(g.view); if (x) x.c++; else mByView.set(g.view, { c: 1, was: g.before }); }
  for (const [v, x] of mByView) {
    const r = p.maia?.[maiaKey(v, 'untimed')];
    if (r) moved.push({ c: x.c, label: `Maia, ${(PLAY_VIEWS.find(([k]) => k === v)?.[1] || v).toLowerCase()}`, now: fmtRating(r), d: Math.round(r.r) - x.was });
  }
  moved.sort((a, b) => b.c - a.c);
  const delta = (d) => (d ? `<span class="delta ${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : '−'}${Math.abs(d)}</span>` : '<span class="delta">±0</span>');
  const ratingsHtml = moved.length ? moved.slice(0, 4).map((x) => `<span class="sum-i">${esc(x.label)} <b>${x.now}</b> ${delta(x.d)}</span>`).join('')
    : '<span class="muted">No rated puzzles or games in the last 7 days.</span>';
  // high scores of the drills played last (only drills with a row in Stats → Drills: runs scored the
  // old way, before a drill's points changed, show nowhere)
  const last = new Map(), rowOf = new Map(DRILL_ROWS.map(([d, l]) => [d, l]));
  for (const x of p.drills || []) if (rowOf.has(x.d) && (!last.has(x.d) || last.get(x.d) < x.t)) last.set(x.d, x.t);
  const label = (k) => rowOf.get(k);
  const drills = [...last].sort((a, b) => b[1] - a[1]).slice(0, 4)
    .map(([k]) => `<span class="sum-i">${esc(label(k))} <b>${drillStats(p, k).best}</b></span>`).join('');
  $('st-sum-list').innerHTML = `<dt>Today</dt><dd>${esc(todayTxt)}</dd>`;
  if (ratingsOff()) return;   // Settings: no ratings or high scores
  $('st-sum-list').innerHTML += `<dt>Last 7 days</dt><dd>${ratingsHtml}</dd>`
    + `<dt>Drill high scores</dt><dd>${drills || '<span class="muted">No 1:00 drill runs yet.</span>'}</dd>`;
  // Blind storm and streak, once played
  const pzHigh = ['storm', 'streak'].map((k) => [k, runStats(p, k)]).filter(([, st]) => st)
    .map(([k, st]) => `<span class="sum-i">${RUN_NAMES[k]} <b>${st.best}</b></span>`).join('');
  if (pzHigh) $('st-sum-list').innerHTML += `<dt>Storm &amp; streak</dt><dd>${pzHigh}</dd>`;
}

function renderStats() {
  if (!stView.op) initStatsViews();
  renderOverview();
  // Tactics: Blind tactics first (once played, or while it is on), then Visualisation tactics per hidden plies
  const curT = trainMode === 'blind' ? BLIND_TRACK : trainMode === 'tactics' && cur ? cur.track : settings.plies;
  let rows = '';
  const tSeries = [];
  const rb = progress.ratings[BLIND_TRACK];
  if (rb || trainMode === 'blind') {
    const x = rb || ratingFor(BLIND_TRACK);
    rows += rowHtml('Blind tactics', x, curT === BLIND_TRACK, ratingCells(x));
    if (rb?.hist?.length) tSeries.push({ key: BLIND_TRACK, label: 'blind', color: BLIND_COLOR, pts: rb.hist, bold: curT === BLIND_TRACK });
  }
  for (let h = 2; h <= 20; h++) {
    const r = progress.ratings[h];
    if (!r && h !== curT) continue;
    const x = r || ratingFor(h);
    rows += rowHtml(`${h} plies`, x, h === curT, ratingCells(x));
    if (r?.hist?.length) tSeries.push({ key: h, label: `${h}`, color: ramp((h - 2) / 18, h), pts: r.hist, bold: h === curT });
  }
  $('rt-t').innerHTML = rows;
  drawChart('chart-t', 'legend-t', tSeries, 'Your tactics ratings will appear here.');
  // Openings, one view
  const V = stView.op;
  $('st-op-view').innerHTML = Object.entries(OP_VIEWS).map(([v, l]) => `<button type="button" data-v="${v}" aria-pressed="${v === V}">${l[0].toUpperCase() + l.slice(1)}</button>`).join('');
  const curO = trainMode === 'opening' && cur ? cur.track : trackKeyFor('opening');
  const order = (k) => { const n = String(k).split(':')[2]; return n === 'w' ? 98 : Number(n) || 99; };   // the old warm-up last
  const oKeys = Object.keys(progress.ratings).filter((k) => k.startsWith(`o:${V}`));
  if (String(curO).startsWith(`o:${V}:`) && !oKeys.includes(curO)) oKeys.push(curO);
  oKeys.sort((a, b) => order(a) - order(b));
  rows = '';
  const oSeries = [];
  for (const k of oKeys) {
    const x = ratingFor(k), n = String(k).split(':')[2];
    const label = n === 'w' ? 'Warm-up (older)' : n ? `${n} plies` : 'mixed lengths';
    rows += rowHtml(label, x, k === curO, ratingCells(x));
    const col = n === 'w' ? GREY : Number(n) >= OP_MIN ? ramp((Number(n) - OP_MIN) / (OP_MAX - OP_MIN), Number(n)) : GREY;
    if (progress.ratings[k]?.hist?.length) oSeries.push({ key: k, label: n === 'w' ? 'warm-up' : n || 'mixed', tag: n === 'w' ? '5–8' : undefined, color: col, pts: progress.ratings[k].hist, bold: k === curO });
  }
  $('rt-o').innerHTML = rows || '<tr><td colspan="5" class="muted">No opening puzzles in this view yet.</td></tr>';
  drawChart('chart-o', 'legend-o', oSeries, 'Your opening ratings will appear here.');
  // Maia: one rating per mode (round pieces, hidden pieces, legal moves, keyboard), all in one table
  // and chart, from blue (easiest) to red (hardest). With the parked clock back (features.js): one
  // mode at a time (switch above the plot) and a rating per time control. Older timed or board games
  // stay stored, just not shown while those are parked.
  const modes = PLAY_VIEWS.concat(FEATURES.maiaBoard ? [['board', 'Board']] : []);
  const modeColor = (v) => { const i = PLAY_VIEWS.findIndex(([k]) => k === v); return i < 0 ? GREY : ramp(i / (PLAY_VIEWS.length - 1), i); };
  const curV = modes.some(([v]) => v === settings.pl?.view) ? settings.pl.view : 'blind';
  const curM = FEATURES.maiaClock ? settings.pl?.tc || 'untimed' : 'untimed';
  const tally = (games) => {
    const x = { n: 0, score: 0, best: null, pts: [] };
    for (const g of [...games].sort((a, b) => a.t - b.t)) if (g.rated) { x.n++; x.score += g.score; x.pts.push([g.t, g.after]); if (x.n >= 5) x.best = Math.max(x.best ?? 0, g.after); }
    return x;
  };
  const cellsFor = (k, x) => { const r = progress.maia?.[k]; return [r ? fmtRating({ r: r.r, rd: r.rd }) : '1500?', x?.n ?? 0, x?.n ? Math.round(100 * x.score / x.n) + '%' : '—', x?.best ?? '—']; };
  $('rt-m-h').textContent = FEATURES.maiaClock ? 'Time control' : 'Mode';
  rows = '';
  const mSeries = [];
  if (!FEATURES.maiaClock) {
    $('st-pl-view').innerHTML = '';
    $('st-maia-note').textContent = 'Glicko-2, one rating per mode, from rated games: Maia plays at your rating in the mode you choose, so it moves with you. Casual games, and wins or draws after peeking, don\'t count.';
    const all = (progress.maia?.games || []).filter((g) => !g.tc);
    for (const [v, label] of modes) {
      const games = all.filter((g) => g.view === v);
      if (!games.length && v !== curV) continue;
      const x = tally(games);
      rows += rowHtml(label, null, v === curV, cellsFor(maiaKey(v, 'untimed'), x));
      if (x.pts.length) mSeries.push({ key: v, label: label.split(' ')[0].toLowerCase(), color: modeColor(v), pts: x.pts, bold: v === curV });
    }
  } else {
    if (!modes.some(([v]) => v === stView.pl)) stView.pl = curV;
    const P = stView.pl;
    $('st-pl-view').innerHTML = modes.map(([v, l]) => `<button type="button" data-v="${v}" aria-pressed="${v === P}">${l}</button>`).join('');
    $('st-maia-note').textContent = 'One rating per time control, from blue (fast) to red (slow); untimed in grey. Each mode has its own ratings.';
    const games = (progress.maia?.games || []).filter((g) => g.view === P);
    for (const [tc, cat] of TIME_CONTROLS) {
      const mine = games.filter((g) => (g.tc || 'untimed') === tc);
      if (!mine.length && !(tc === curM && P === curV)) continue;
      const x = tally(mine);
      rows += rowHtml(`${tcName(tc)}${tc === 'untimed' ? '' : ` · ${cat}`}`, null, tc === curM && P === curV, cellsFor(maiaKey(P, tc), x));
      const sp = tcSpeed(tc);
      if (x.pts.length) mSeries.push({ key: tc, label: tcName(tc), color: sp == null ? GREY : ramp(sp, Math.round(sp * 10)), pts: x.pts, bold: tc === curM });
    }
  }
  $('rt-m').innerHTML = rows || '<tr><td colspan="5" class="muted">No games against Maia yet.</td></tr>';
  drawChart('chart-m', 'legend-m', mSeries, 'Your ratings against Maia will appear here.');
  renderThemeStats();
  drillsUI.renderStats($('dr-stats'));
  runsUI.renderStats($('rn-stats'));
  if (memoUI) memoUI.renderStats($('st-memo'), $('mm-stats')); else $('st-memo').hidden = true;
}
// trackKey() for a mode other than the current one
function trackKeyFor(mode) { const m = trainMode; trainMode = mode; const k = trackKey(); trainMode = m; return k; }

// Themes that describe length, source or outcome rather than a tactic.
const GENERIC_THEMES = new Set(['short', 'long', 'veryLong', 'oneMove', 'master', 'masterVsMaster', 'superGM',
  'advantage', 'crushing', 'equality']);
function renderThemeStats() {
  const agg = new Map();
  for (const a of progress.attempts) {
    if (a.d == null) continue;   // rated first attempts only
    const themes = a.th || puzzleById(a.id)?.themes || [];
    for (const t of themes) {
      if (GENERIC_THEMES.has(t)) continue;
      const x = agg.get(t) || { n: 0, w: 0, sum: 0 };
      x.n++; x.w += a.ok ? 1 : 0; x.sum += a.pr; agg.set(t, x);
    }
  }
  const rows = [...agg].filter(([, x]) => x.n >= 3)
    .map(([t, x]) => ({ t, ...x, perf: Math.round(x.sum / x.n + 400 * (2 * x.w - x.n) / x.n) }))
    .sort((a, b) => a.perf - b.perf);
  $('th-body').innerHTML = rows.length ? rows.map((r) => `<tr><td>${esc(themeName(r.t))}</td><td>${r.n}</td><td>${Math.round(100 * r.w / r.n)}%</td><td class="rt">${r.perf}</td><td><button type="button" class="practice" data-t="${esc(r.t)}">Practice</button></td></tr>`).join('')
    : '<tr><td colspan="5" class="muted">Play a few more puzzles to see your strong and weak themes.</td></tr>';
}

const chartRO = new Map();
// One rating-history chart: series [{ key, label, color, pts: [[t, rating, rd]…], bold }].
function drawChart(svgId, legendId, series, empty) {
  const svg = $(svgId);
  const W = svg.clientWidth, H = svg.clientHeight;
  if (!chartRO.has(svgId)) { const ro = new ResizeObserver(() => drawChart(svgId, legendId, svg.__series || [], svg.__empty)); ro.observe(svg); chartRO.set(svgId, ro); }
  svg.__series = series; svg.__empty = empty;
  if (!W || !H) return;
  if (!series.length) {
    svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="currentColor" opacity=".6" font-size="14">${esc(empty)}</text>`;
    $(legendId).innerHTML = ''; return;
  }
  // (a loop, not Math.min(...list): a long history would be too many arguments for some browsers)
  let t0 = Infinity, t1 = -Infinity, r0 = Infinity, r1 = -Infinity;
  for (const s of series) for (const [t, r] of s.pts) { t0 = Math.min(t0, t); t1 = Math.max(t1, t); r0 = Math.min(r0, r); r1 = Math.max(r1, r); }
  r0 = Math.floor((r0 - 50) / 100) * 100; r1 = Math.ceil((r1 + 50) / 100) * 100;
  const L = 44, R = 52, T = 10, B = 24;   // room on the right for the line labels
  const X = (t) => L + (t1 === t0 ? (W - L - R) / 2 : (t - t0) / (t1 - t0) * (W - L - R));
  const Y = (r) => T + (r1 - r) / (r1 - r0) * (H - T - B);
  const step = (r1 - r0) > 800 ? 200 : 100;
  let g = '';
  for (let r = r0; r <= r1; r += step) g += `<line x1="${L}" x2="${W - R}" y1="${Y(r)}" y2="${Y(r)}" stroke="currentColor" opacity=".12"/><text x="${L - 6}" y="${Y(r) + 4}" text-anchor="end" font-size="11" fill="currentColor" opacity=".6">${r}</text>`;
  const fmtD = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  g += `<text x="${L}" y="${H - 6}" font-size="11" fill="currentColor" opacity=".6">${fmtD(t0)}</text>`;
  if (t1 > t0 && W > 360) g += `<text x="${W - R}" y="${H - 6}" text-anchor="end" font-size="11" fill="currentColor" opacity=".6">${fmtD(t1)}</text>`;
  for (const s of [...series].sort((a, b) => a.bold - b.bold)) {   // the current one on top
    const d = s.pts.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join('');
    g += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.bold ? 3.2 : 1.8}" stroke-linejoin="round"/>`;
    const last = s.pts[s.pts.length - 1];
    g += `<circle cx="${X(last[0])}" cy="${Y(last[1])}" r="${s.bold ? 4.5 : 3.5}" fill="${s.color}"/>`;
  }
  // each line's label next to its last point, nudged apart so they don't overlap
  const labels = series.filter((s) => !s.solo).map((s) => { const p = s.pts[s.pts.length - 1]; return { s, x: X(p[0]), y: Y(p[1]) + 4 }; }).sort((a, b) => a.y - b.y);
  for (let i = 1; i < labels.length; i++) if (labels[i].y - labels[i - 1].y < 12 && Math.abs(labels[i].x - labels[i - 1].x) < 40) labels[i].y = labels[i - 1].y + 12;
  for (const l of labels) g += `<text x="${(l.x + 7).toFixed(1)}" y="${l.y.toFixed(1)}" font-size="11" font-weight="${l.s.bold ? 700 : 500}" fill="${l.s.color}">${esc(l.s.tag ?? l.s.label)}</text>`;
  svg.innerHTML = g;
  $(legendId).innerHTML = series.filter((s) => !s.solo).map((s) => `<span${s.bold ? ' class="cur"' : ''}><i style="background:${s.color}"></i>${esc(s.label)}</span>`).join('');
}

// ------------------------------------------------- backup & other devices --
// A backup file = progress + settings (progress-model.js makeBackup). Opening one shows what it
// would add, then merges (default) or replaces. The same merge runs for other open tabs and, later,
// for a sync server; only the way the backup travels would differ.
let storageKept = null;
const puzzleById = (id) => store.byId.get(id);   // (every puzzle loaded, of any pool)
function puzzleRd(id) { return puzzleById(id)?.rd; }
// an opening puzzle's game length (plies from move 1), for the old warm-up results (deriveRatings)
function puzzlePly(id) { return puzzleById(id)?.ply; }
function setProgress(p, persist = true) {
  progress = p;
  [seen, seenB] = seenSets();
  if (needsPuzzleUpgrade()) ensureAllPuzzles();   // e.g. an old backup: see upgradeWithPuzzles
  if (persist) saveProgress(); else renderBackupNotice();
  renderRating();
  if (currentTab === 'stats') renderStats();
  if (currentTab === 'settings') renderBackup();
}
const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;
function describe(c, runsWord = null) {
  const parts = [];
  if (c.attempts) parts.push(plural(c.attempts, 'puzzle'));
  if (c.endgames) parts.push(plural(c.endgames, 'endgame'));
  if (c.maia) parts.push(plural(c.maia, 'Maia game'));
  if (c.miniatures) parts.push(plural(c.miniatures, 'miniature'));
  if (c.drills) parts.push(plural(c.drills, 'drill run'));
  if (c.pzruns) parts.push(plural(c.pzruns, 'storm or streak run'));
  if (c.memo) parts.push(plural(c.memo, 'memorisation run'));
  if (c.mygames) parts.push(plural(c.mygames, 'own game'));
  if (runsWord && c.runs) parts.push(plural(c.runs, runsWord));
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0] || '';
}
const fmtWhen = (t) => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const fmtDay = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const bkMsg = (t, cls = '') => { const m = $('bk-msg'); m.textContent = t; m.className = 'feedback ' + cls; };
const backupText = () => JSON.stringify(makeBackup({ progress, settings, settingsAt: meta.settingsAt,
  device: { id: meta.device.id, label: meta.device.label }, build: typeof __BUILD__ !== 'undefined' ? __BUILD__ : 'dev' }));

function renderBackup() {
  const st = backupStatus(progress, meta);
  const synced = isOn('lichessLogin') && loadAuth() && sync.state.configured && sync.state.on;
  let t = `Your progress is stored ${synced ? 'in this browser and synced with your Lichess account' : `only in this browser (${meta.device.label})`}: ${describe(counts(progress)) || 'nothing yet'}. Last backup: ${ago(st.last)}`;
  if (st.last && st.unsaved) t += `, ${plural(st.unsaved, 'new result')} since then`;
  t += '.';
  if (storageFull) t += " This browser's storage for the app is full: new results aren't kept here any more, so save a backup now.";
  else if (storageKept === false && st.unsaved + resultsTotal() > 0) t += " This browser may clear it if you don't use the app for a while, so keep a backup.";
  $('bk-summary').textContent = t;
  const first = shareFirst();
  $('bk-save').textContent = first ? 'Save or send backup…' : 'Save backup file';
  $('bk-share').hidden = first || !canShareFile();
}
const resultsTotal = () => Object.values(counts(progress)).reduce((a, b) => a + b, 0);
function renderBackupNotice() {
  const el = $('bk-remind');
  if (!el) return;
  const st = backupStatus(progress, meta);
  $('bk-remind-later').hidden = storageFull;
  if (storageFull) {
    el.hidden = false;
    $('bk-remind-text').textContent = "This browser's storage for the app is full, so new results aren't kept here any more. Save a backup now so nothing is lost.";
    return;
  }
  el.hidden = !st.remind;
  if (st.remind) {
    $('bk-remind-text').textContent = st.last ? `${plural(st.unsaved, 'new result')} since your last backup (${ago(st.last)}).`
      : `${plural(st.unsaved, 'result')} so far and no backup yet. They're stored only in this browser.`;
  }
}

async function saveBackup(how) {   // 'auto': share sheet on phones, a download on computers; 'share': share sheet
  const text = backupText(), name = backupFileName(), size = `${Math.max(1, Math.round(text.length / 1024))} KB`;
  let where = 'download';
  try {
    if (how === 'share' || shareFirst()) {
      if (!(await shareFile(text, name))) { bkMsg('Not saved: the share sheet was closed.'); return false; }
      where = 'share';
    } else downloadFile(text, name);
  } catch {
    downloadFile(text, name);   // sharing isn't allowed here: download instead
  }
  meta.backup = { at: Date.now(), how: where };
  meta.snoozeUntil = 0;
  saveMeta(meta);
  bkMsg(where === 'share' ? `Backup sent (${name}, ${size}).` : `Saved ${name} (${size}) to your downloads.`, 'good');
  renderBackup(); renderBackupNotice();
  return true;
}

let pending = null;   // an opened backup waiting for Merge / Replace
function previewBackup(text) {
  let b;
  try { b = readBackup(text); } catch (e) { bkMsg(`Couldn't open it: ${e.message}.`, 'bad'); return; }
  const merged = mergeProgress(progress, b.progress, { puzzleRd, puzzlePly });
  const replaced = deriveRatings(normaliseProgress(b.progress), { puzzleRd, puzzlePly });
  pending = { b, merged, replaced, add: compare(progress, merged), lose: compare(progress, replaced) };
  const mine = b.device?.id && b.device.id === meta.device.id;
  $('bk-pv-title').innerHTML = `<b>Backup from ${esc(b.exported ? fmtWhen(b.exported) : 'an unknown date')}</b>`
    + (b.device?.label ? ` · ${esc(b.device.label)}${mine ? ' (this browser)' : ''}` : '');
  let body = `Contains ${describe(counts(b.progress)) || 'no results'}. `;
  body += pending.add.changed && Object.values(pending.add.added).some(Boolean)
    ? `New for this device: ${describe(pending.add.added, 'miniature run')}.` : 'Everything in it is already on this device.';
  const older = b.progress.attempts.concat(b.progress.endgames, b.progress.maia?.games || []).filter((x) => x.t <= progress.clearedAt).length;
  if (older) body += ` ${plural(older, 'result')} in it ${older === 1 ? 'is' : 'are'} from before you reset this device (${fmtDay(progress.clearedAt)}), so Merge leaves ${older === 1 ? 'it' : 'them'} out; Replace brings ${older === 1 ? 'it' : 'them'} back.`;
  $('bk-pv-body').textContent = body;
  const fresh = !Object.values(counts(progress)).some(Boolean);
  $('bk-settings').checked = fresh && !!b.settings;
  $('bk-settings').disabled = !b.settings;
  document.querySelector('input[name=bk-mode][value=merge]').checked = true;
  $('bk-preview').hidden = false;
  bkMsg('');
  updatePreview();
  $('bk-preview').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
function updatePreview() {
  if (!pending) return;
  const mode = document.querySelector('input[name=bk-mode]:checked').value;
  const { b, add, lose } = pending;
  let warn = '';
  if (mode === 'merge' && Object.values(add.removed).some(Boolean)) {
    warn = b.progress.clearedAt > progress.clearedAt
      ? `The progress in this backup was reset on ${fmtDay(b.progress.clearedAt)}. Merging also removes this device's results from before then: ${describe(add.removed, 'miniature run')}.`
      : `Merging also removes results that were deleted on the other device: ${describe(add.removed, 'miniature run')}.`;
  }
  if (mode === 'replace' && Object.values(lose.removed).some(Boolean)) warn = `Replacing deletes results that are only on this device: ${describe(lose.removed, 'miniature run')}.`;
  $('bk-pv-warn').textContent = warn;
  $('bk-pv-warn').hidden = !warn;
  $('bk-apply').textContent = mode === 'replace' ? 'Replace' : 'Merge';
}
function applyBackup() {
  if (!pending) return;
  const mode = document.querySelector('input[name=bk-mode]:checked').value;
  const { b, merged, replaced, add } = pending;
  const lines = unionSavedLines(settings.savedLines, b.settings?.savedLines);
  if ($('bk-settings').checked && b.settings) {
    // update in place: the opening, endgame and play panels hold this object
    for (const k of Object.keys(settings)) delete settings[k];
    Object.assign(settings, defaults(), JSON.parse(JSON.stringify(b.settings)), { savedLines: lines });
    if (!settings.keypadSet) settings.keypad = isPhone();   // never chosen by hand: this device's default
    // a backup from an older version: its settings take today's form, and settings it didn't have
    // yet (e.g. the drills under More) get their defaults
    migrateSettings(); fixOpBin();
    playSettings(settings); endgameSettings(settings); drillSettings(settings);
    net.offline = !!settings.offline;
    saveSettings();
    renderSettings(); applyBoardLook(); applyKeypad();
  } else if (lines.length !== (settings.savedLines || []).length) {
    settings.savedLines = lines; saveSettings();   // saved opening lines are kept from both sides
  }
  setProgress(mode === 'replace' ? replaced : merged);
  pending = null;
  $('bk-preview').hidden = true;
  if (mode === 'replace') bkMsg(`Replaced: this device now has ${describe(counts(progress)) || 'no results'}.`, 'good');
  else if (add.changed) bkMsg(`Merged: added ${describe(add.added, 'miniature run') || 'nothing new'}. Ratings recalculated.`, 'good');
  else bkMsg('Nothing new: this device already had everything in that backup.', 'good');
  renderBackup(); renderStats(); renderRating();
}

function bindData() {
  if (/iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)) {
    $('bk-file').removeAttribute('accept');   // iOS greys out some files when a type filter is set
  }
  $('bk-save').onclick = () => saveBackup('auto');
  $('bk-share').onclick = () => saveBackup('share');
  $('bk-remind-save').onclick = () => saveBackup('auto');
  $('bk-remind-later').onclick = () => { meta.snoozeUntil = Date.now() + REMIND_EVERY; saveMeta(meta); renderBackupNotice(); };
  $('bk-file').onchange = async (e) => {
    const f = e.target.files[0];
    e.target.value = '';   // so the same file can be chosen again
    if (f) previewBackup(await f.text());
  };
  for (const r of document.querySelectorAll('input[name=bk-mode]')) r.onchange = updatePreview;
  $('bk-apply').onclick = applyBackup;
  $('bk-cancel').onclick = () => { pending = null; $('bk-preview').hidden = true; bkMsg(''); };
  $('bk-copy').onclick = async () => {
    const text = backupText();
    try { await navigator.clipboard.writeText(text); bkMsg('Backup copied as text. Paste it somewhere safe, e.g. a note or an email to yourself.', 'good'); }
    catch {
      $('bk-textbox').hidden = false; $('bk-text').value = text; $('bk-text').select();
      bkMsg('Copying was blocked; the text is selected above, copy it with Cmd/Ctrl+C.');
    }
  };
  $('bk-paste').onclick = () => { $('bk-textbox').hidden = false; $('bk-text').value = ''; $('bk-text').focus(); };
  $('bk-text-ok').onclick = () => { const t = $('bk-text').value; if (!t.trim()) return; $('bk-textbox').hidden = true; previewBackup(t); };
  $('bk-text-cancel').onclick = () => { $('bk-textbox').hidden = true; };
  let armed = false;
  $('btn-reset').onclick = () => {
    if (!armed) { armed = true; $('btn-reset').textContent = 'Click again to erase all progress'; setTimeout(() => { armed = false; $('btn-reset').textContent = 'Reset…'; }, 4000); return; }
    // clearedAt makes the reset stick when an older copy is merged in later (another tab, a backup)
    setProgress(normaliseProgress({ clearedAt: Date.now() }));
    armed = false; $('btn-reset').textContent = 'Reset…';
    bkMsg('Progress erased.', 'good'); renderBackup();
  };
}

// -------------------------------------------------------------------- tabs --
// Pages: home (the first page on a first visit; the home icon), about and install ("Use visuallychess
// as an app", src/install.js; both only from the home page), the training sections, stats and
// settings. Home, about, install, stats and settings have no board.
// The app reopens on the page used last.
const PANES = ['home', 'about', 'install', 'feedback', 'train', 'endgames', 'games', 'drills', 'memo', 'runs', 'stats', 'settings'];
// Tactics → Blind storm and Blind streak (src/runs.js): two pages that share one pane, as Visualisation
// tactics ("train"), Blind tactics ("blind") and Opening do
const RUN_TABS = new Set(['storm', 'streak']);
const TRAIN_TABS = { train: 'tactics', blind: 'blind', opening: 'opening' };   // page → trainMode
const paneOf = (name) => (TRAIN_TABS[name] ? 'train' : RUN_TABS.has(name) ? 'runs' : name);
const NO_BOARD = new Set(['home', 'about', 'install', 'feedback', 'stats', 'settings']);
const KEY_TAB = 'bt.v1.tab';
// Stats and Settings open over the page you were on, and pressing their icon again takes you back
// to it as you left it: an open game, open section settings, how far down you were. They stack
// like a back button: Memorisation → Stats → Settings, then the Settings icon goes back to Stats
// and the Stats icon to Memorisation. Only the page names outlive a reload. Going to any other
// page forgets the trail.
const OVERLAYS = new Set(['stats', 'settings']);
const KEY_BACK = 'bt.v1.back';
let backTrail = [];   // [{ tab, tune, y }] under the open Stats/Settings, newest last
let barHold = 0;      // until then, scrolling back to where you were doesn't slide the top bar away
function saveTrail() { try { localStorage.setItem(KEY_BACK, JSON.stringify(backTrail.map((e) => e.tab))); } catch { /* storage off */ } }
function loadTrail() {
  try {
    const t = JSON.parse(localStorage.getItem(KEY_BACK) || '[]');
    if (Array.isArray(t)) backTrail = t.filter((x) => typeof x === 'string').slice(-2).map((tab) => ({ tab }));
  } catch { /* storage off or garbled */ }
}
// before showTab leaves the page you are on for `name`
function noteTrail(name) {
  if (!OVERLAYS.has(name)) backTrail = [];
  else {
    const i = backTrail.findIndex((e) => e.tab === name);
    if (i >= 0) backTrail.length = i;   // it was under this page (Stats → Settings → Stats)
    else if (currentTab) backTrail.push({ tab: currentTab, tune: tuning, y: window.scrollY });
  }
  saveTrail();
}
function goBack() {
  const e = backTrail.pop();
  if (e) showTab(e.tab, e);
  else showTab('home');   // nothing to go back to: Home, from the top
}
function restorePage(e) {
  const pane = e.tune && $(TUNE_PANES[e.tune]);
  if (pane && !pane.hidden) setTune(e.tune, true);
  if (e.y == null) return;
  const to = () => { barHold = performance.now() + 400; window.scrollTo(0, e.y); };
  to();
  requestAnimationFrame(() => { if (Math.abs(window.scrollY - e.y) > 2) to(); });   // a board drawn late
}
// Drop-downs under three tabs (December 2026): Visualisation (Visualisation tactics, Opening
// visualisation), Blind tactics (Blind tactics, Blind storm, Blind streak) and Drills. On phones and in
// narrow windows, where Memorisation has no tab of its own, Drills is called More and has Memorisation
// on top (app.css). With a mouse a menu opens as the pointer comes over its tab and closes when it leaves
// tab and menu; a click on Visualisation or Blind tactics opens the tab's own page (its data-tab), a
// click on Drills / More only opens its menu. A tap (touch screens) or Enter / Space (keyboard) on any of them
// opens or closes its menu.
const MENUS = { 'vis-btn': 'vis-menu', 'blind-btn': 'blind-menu', 'more-btn': 'more-menu' };
// pages reached through a drop-down whose tab is marked while they are open (the tab's own page: itself)
const TAB_OF = { opening: 'train', storm: 'blind', streak: 'blind' };
let menuOpen = null, menuTimer = 0, tabPointer = '';
function openMenu(id) {
  if (menuOpen && menuOpen !== id) closeMenus();
  const btn = $(id), m = $(MENUS[id]);
  menuOpen = id;
  m.hidden = false;
  btn.setAttribute('aria-expanded', 'true');
  for (const b of m.querySelectorAll('[data-drill]')) b.setAttribute('aria-current', String(currentTab === 'drills' && b.dataset.drill === settings.dr?.cur));
  for (const b of m.querySelectorAll('[data-go]')) b.setAttribute('aria-current', String(currentTab === b.dataset.go));
  const r = btn.getBoundingClientRect(), w = m.offsetWidth;
  m.style.top = `${Math.round(r.bottom + 4)}px`;
  m.style.left = `${Math.round(Math.max(6, Math.min(r.left + r.width / 2 - w / 2, document.documentElement.clientWidth - w - 6)))}px`;
}
function closeMenus() {
  clearTimeout(menuTimer);
  if (!menuOpen) return;
  $(MENUS[menuOpen]).hidden = true;
  $(menuOpen).setAttribute('aria-expanded', 'false');
  menuOpen = null;
}
function bindMenus() {
  $('more-menu').onclick = (e) => {
    const b = e.target.closest('[data-drill]'); if (!b) return;
    closeMenus();
    drillsUI.select(b.dataset.drill);
    showTab('drills');
  };
  // (the other menus' items, and Memorisation in this one, are [data-go] links: the page-wide handler in bind() opens them)
  for (const [id, mid] of Object.entries(MENUS)) {
    const enter = (e) => { if (e.pointerType !== 'mouse') return; clearTimeout(menuTimer); if (menuOpen !== id) openMenu(id); };
    const leave = (e) => {
      if (e.pointerType !== 'mouse') return;
      clearTimeout(menuTimer);
      menuTimer = setTimeout(() => { if (menuOpen === id) closeMenus(); }, 250);   // time to cross the gap to the menu
    };
    for (const el of [$(id), $(mid)]) { el.addEventListener('pointerenter', enter); el.addEventListener('pointerleave', leave); }
  }
  document.querySelector('.tabs').addEventListener('pointerdown', (e) => { tabPointer = e.pointerType; }, true);
  document.addEventListener('pointerdown', (e) => {
    if (menuOpen && !$(MENUS[menuOpen]).contains(e.target) && !e.target.closest(`#${menuOpen}`)) closeMenus();
  }, true);
  document.addEventListener('keydown', (e) => {
    if (!menuOpen) return;
    const items = [...$(MENUS[menuOpen]).querySelectorAll('[role=menuitem]')].filter((x) => x.getClientRects().length), i = items.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); const id = menuOpen; closeMenus(); $(id).focus(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); e.stopPropagation();
      const n = items.length, down = e.key === 'ArrowDown';   // from outside the list: the first or the last item
      items[i < 0 ? (down ? 0 : n - 1) : (i + (down ? 1 : n - 1)) % n]?.focus();
    }
  }, true);
  window.addEventListener('resize', closeMenus);
  window.addEventListener('scroll', closeMenus, { passive: true });
}

// A link to a page or drill (src/links.js linkTarget / addressTarget): open it. False when there is none.
function openLink(t) {
  if (!t) return false;
  if (t.drill) drillsUI.select(t.drill);
  showTab(t.tab);
  return true;
}

// The tab of the page you're on. Memorisation: its own where the bar has room for it, else More.
const memoTab = window.matchMedia('(min-width: 1000px)');   // as in app.css, "Memorisation tab"
function markTab() {
  const tab = currentTab === 'memo' && !memoTab.matches ? 'drills' : TAB_OF[currentTab] || currentTab;
  for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
}
memoTab.addEventListener?.('change', markTab);

// back: the trail entry when going back from Stats/Settings (goBack), to put the page back as it was
function showTab(name, back = null) {
  if (!PANES.includes(paneOf(name))) name = 'home';
  if (back) saveTrail(); else if (name !== currentTab) noteTrail(name);
  if (tuning) setTune(tuning, false);
  const moved = name !== currentTab;
  currentTab = name;
  markTab();
  for (const [t, label] of [['stats', 'Stats'], ['settings', 'Settings']]) {
    const b = document.querySelector(`.tabs [data-tab="${t}"]`), l = t === name ? `Close ${label.toLowerCase()}` : label;
    b.title = l; b.setAttribute('aria-label', l);
  }
  const pane = paneOf(name);
  for (const t of PANES) $('pane-' + t).hidden = t !== pane;
  // the drills: only Coordinates has a board
  $('layout').classList.toggle('noboard', NO_BOARD.has(name) || (name === 'drills' && !drillsUI.hasBoard())
    || (name === 'games' && !!playUI && !playUI.hasBoard()) || (name === 'memo' && !memoUI?.hasBoard()));
  placePlayControls();
  closeMenus();
  try { localStorage.setItem(KEY_TAB, name); } catch { /* storage off */ }
  showLink(linkFor(name, settings.dr?.cur));   // the address bar: this page's link (src/links.js)
  if (moved && !back) window.scrollTo(0, 0);
  if (TRAIN_TABS[name]) setTrainMode(TRAIN_TABS[name]);
  syncBoards();
  if (name === 'endgames') endgameUI.show(); else endgameUI.hide();
  if (name === 'games') playUI.show(); else playUI.hide();
  if (name === 'drills') drillsUI.show(); else drillsUI.hide();
  if (name === 'memo') memoUI?.show(); else memoUI?.hide();
  if (RUN_TABS.has(name)) runsUI.show(name); else runsUI.hide();
  if (RUN_TABS.has(name)) ensurePuzzles('br');
  else if (TRAIN_TABS[name]) ensurePuzzles(kindOf(TRAIN_TABS[name]));
  if (name === 'install') installUI.render();
  if (name === 'feedback') feedbackUI.show();
  if (TRAIN_TABS[name]) cg.redrawAll();   // (a redraw of a hidden board would draw NaN arrows)
  if (name === 'stats') { if (!back || stView.op == null) initStatsViews(); renderStats(); }   // back: the views you picked stay
  if (name === 'settings') { renderSettings(); renderBackup(); renderAccount(); refreshAccount(); }
  if (name === 'stats') renderBackupNotice();
  if (back) restorePage(back);
  guideUI?.pageShown(name);   // the page's guide, the first time it opens here
}

// ---------------------------------------------------------- Lichess login --
// Settings → Lichess account (src/lichess.js). The login itself finishes on lichess-login.html,
// which sends this page back here; other tabs hear about it through storage events and a
// BroadcastChannel, and look again whenever they come back to the front.
const liMsg = (text, cls = '') => { const m = $('li-msg'); m.textContent = text; m.className = `feedback ${cls}`.trim(); };
function renderAccount() {
  if (!isOn('lichessLogin')) return;
  const a = loadAuth();
  $('li-in').hidden = !a; $('li-out').hidden = !!a;
  if (a) { $('li-user').textContent = a.username; $('li-user').href = `${LICHESS}/@/${encodeURIComponent(a.username)}`; }
  const sy = sync.state;
  $('li-sync-row').hidden = !sy.configured; $('li-more').hidden = !sy.configured;
  $('li-sync-on').checked = sy.on;
  $('li-sync-now').hidden = !sy.configured || !sy.on;
  $('li-sync-now').disabled = sync.busy;
  $('li-sync-status').textContent = syncStatus(sy);
  const preview = window.top !== window.self;   // the claude.ai preview runs the app in a frame
  $('li-login').disabled = preview;
  if (preview && !a) liMsg('Logging in works on the website itself, not in this preview.');
}
function syncStatus(sy) {
  if (!sy.configured) return 'Syncing your progress between devices comes next.';
  if (!sy.on) return 'Sync is off on this device.';
  if (sync.busy) return 'Syncing…';
  if (net.offline) return 'Offline mode is on, so nothing is synced.';
  if (sy.err === 'network') return 'Couldn\'t sync: no connection. It tries again by itself.';
  if (sy.err && sy.err !== 'login') return `Couldn't sync (${sy.err}). It tries again later.`;
  if (!sy.at) return 'Not synced yet.';
  const m = Math.floor((Date.now() - sy.at) / 60e3);
  const when = m < 1 ? 'just now' : m < 60 ? `${m} minute${m === 1 ? '' : 's'} ago`
    : new Date(sy.at).toDateString() === new Date().toDateString() ? `today at ${new Date(sy.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}` : `on ${fmtWhen(sy.at)}`;
  return `Synced ${when}.`;
}
// Sync now, and say what came from the other devices
async function syncAndSay(opts) {
  const r = await sync.now(opts);
  if (r && typeof r === 'object' && r.changed) {
    const added = describe(r.added, 'miniature run');
    liMsg(added ? `From your other devices: ${added}.` : 'Synced with your other devices.', 'good');
  } else if (r === 'login') liMsg('Your Lichess login ended (it expired or was cancelled on Lichess). Log in again to sync.', 'bad');
  renderAccount();
  return r;
}
// at most once a day: is the login still good on Lichess's side?
function refreshAccount() {
  if (!isOn('lichessLogin') || !loadAuth()) return;
  checkAuth().then((r) => {
    if (r === 'ended') liMsg('Your Lichess login ended (it expired or was cancelled on Lichess). Log in again to continue.', 'bad');
    renderAccount();
  });
}
function bindAccount() {
  $('li-login').onclick = () => {
    liMsg('');
    let started;
    try { started = startLogin(); } catch (e) { liMsg(`Can't log in now: ${e.message}.`, 'bad'); return; }
    started.catch((e) => liMsg(`Couldn't start the login (${e.message}).`, 'bad'));
  };
  $('li-logout').onclick = async () => {
    liMsg('');
    sync.forget();
    const revoked = await logout();
    renderAccount();
    liMsg(revoked ? 'Logged out. The login is cancelled on Lichess too.'
      : 'Logged out here. Lichess couldn\'t be reached to cancel the login there; you can do that under Lichess → Preferences → Security.');
  };
  $('li-sync-on').onchange = (e) => { liMsg(''); sync.setOn(e.target.checked); renderAccount(); };
  $('li-sync-now').onclick = () => { liMsg(''); syncAndSay(); };
  $('li-delete').onclick = () => { $('li-delete-ask').hidden = false; };
  $('li-delete-no').onclick = () => { $('li-delete-ask').hidden = true; };
  $('li-delete-ok').onclick = async () => {
    $('li-delete-ask').hidden = true;
    try { await sync.deleteRemote(); liMsg('Your synced data is deleted, and sync is off on this device.', 'good'); }
    catch (e) { liMsg(`Couldn't delete it (${e.message}). Try again later.`, 'bad'); }
    renderAccount();
  };
  let wasIn = !!loadAuth();
  onAuthChange(() => {
    renderAccount();
    const isIn = !!loadAuth();
    if (isIn && !wasIn) syncAndSay();          // just logged in in another tab: first sync
    if (!isIn && wasIn) sync.forget();
    wasIn = isIn;
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && currentTab === 'settings') renderAccount(); });
  window.addEventListener('focus', () => { if (currentTab === 'settings') renderAccount(); });
  // About page: tap the title five times to switch test features on or off (also inside an installed app)
  let taps = [];
  $('about-title').addEventListener('click', () => {
    const now = Date.now();
    taps = taps.filter((t) => now - t < 3000).concat(now);
    if (taps.length < 5) return;
    taps = [];
    setTestFeatures(!testFeatures());
    parkFeatures();
    const n = $('test-note');
    n.textContent = testFeatures() ? 'Test features are on in this browser. Tap the title five times again to switch them off.'
      : 'Test features are off again.';
    n.hidden = false;
  });
}

// ------------------------------------------------------- section settings --
// Each training section has its own settings behind the icon at the top of its panel. Open, they
// take the place of the move list and buttons (on phones also of the board); the icon or Done
// closes them. Settings work straight away, as in the Settings tab.
let tuning = null;   // 'train' | 'endgames' | 'games' while that section's settings are open
const TUNE_PANES = { train: 'pane-train', endgames: 'pane-endgames', games: 'pane-games' };
function renderTuneGroups() {
  const op = trainMode === 'opening';
  $('ss-tactics').hidden = op; $('ss-opening').hidden = !op;
  $('ss-plies').hidden = trainMode === 'blind';
  const b = document.querySelector('.tune[data-tune=train]');
  b.setAttribute('aria-label', op ? 'Opening settings' : trainMode === 'blind' ? 'Blind tactics settings' : 'Visualisation tactics settings');
}
function setTune(sec, on) {
  if (on && tuning && tuning !== sec) setTune(tuning, false);
  const pane = $(TUNE_PANES[sec]);
  if (!pane) return;
  if (on) tuning = sec; else if (tuning === sec) tuning = null;
  $(`ss-${sec}`).hidden = !on;
  pane.classList.toggle('tuning', on);   // the top strip says "Settings" and stays at the top
  for (const el of pane.querySelectorAll(':scope > .play-only')) el.hidden = on;
  pane.querySelector('.tune').setAttribute('aria-expanded', String(on));
  $('layout').classList.toggle('tuning', !!tuning);
  if (on) {
    if (sec === 'train') { renderTuneGroups(); renderSettings(); renderOpView(); }
    else if (sec === 'endgames') endgameUI.renderSettings();
    else if (sec === 'games') playUI.renderSettings();
    // "Explanation" at the bottom: the page's guide (Visualisation tactics, Blind tactics and Opening share a panel)
    // (folded each time the settings open)
    const fold = $(`ss-${sec}`).querySelector('.guide-fold');
    if (fold) { fold.open = false; fold.querySelector('.guide-body').innerHTML = guideHtml(currentTab); }
  } else if (sec === 'train' && cur && !cur.done && !settings.keypad && currentTab !== 'home') $('move-in').focus({ preventScroll: true });
  if (stacked.matches) window.scrollTo(0, 0);
}

// -------------------------------------------------------------------- init --
function bind() {
  document.querySelector('.tabs').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (MENUS[b.id]) {
      // a mouse click (not the keyboard: detail 0): Drills / More keeps its menu open, the others open their own page
      const mouse = e.detail > 0 && tabPointer === 'mouse';
      if (!mouse) { if (menuOpen === b.id) closeMenus(); else openMenu(b.id); return; }
      if (b.id === 'more-btn') { openMenu(b.id); return; }
      closeMenus();
    }
    if (OVERLAYS.has(b.dataset.tab) && b.dataset.tab === currentTab) goBack();   // pressed again: back where you were
    else showTab(b.dataset.tab);
  };
  bindMenus();
  // links between pages (home cards, about, the name in the header)
  document.addEventListener('click', (e) => { const g = e.target.closest('[data-go]'); if (g) { e.preventDefault(); showTab(g.dataset.go); } });
  window.addEventListener('hashchange', () => openLink(linkTarget(location.hash)));   // a #name pasted into this tab's address bar
  // the home page's Drills card: one link per drill, like the Drills menu
  $('pane-home').addEventListener('click', (e) => { const d = e.target.closest('[data-drill]'); if (d) { drillsUI.select(d.dataset.drill); showTab('drills'); } });
  $('update-box').onclick = () => location.reload();   // the new version is already installed (sw.js)
  bindAccount();
  for (const b of document.querySelectorAll('.tune')) b.onclick = () => setTune(b.dataset.tune, tuning !== b.dataset.tune);
  for (const b of document.querySelectorAll('[data-tune-done]')) b.onclick = () => setTune(b.dataset.tuneDone, false);
  $('filt-tag').onclick = () => {
    const k = fk();
    setTune('train', true);
    $('fold-themes').open = settings[k.themes].length > 0; $('fold-open').open = !!settings[k.open];
    ($('fold-themes').open ? $('fold-themes') : $('fold-open')).scrollIntoView?.({ block: 'nearest' });
  };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && tuning) { e.preventDefault(); setTune(tuning, false); } });
  // The top bar stays at the top; on phones it slides away while you scroll down and comes back as
  // soon as you scroll up. --hdr is how much of the screen it covers, for the sticky settings strip.
  const topBar = document.querySelector('.top'), phone = window.matchMedia('(max-width: 600px)');
  let lastY = window.scrollY;
  const setHdr = () => document.documentElement.style.setProperty('--hdr', `${topBar.classList.contains('away') ? 0 : topBar.offsetHeight}px`);
  window.addEventListener('scroll', () => {
    const y = window.scrollY, d = y - lastY;
    lastY = y;
    if (performance.now() < barHold) return;
    const away = topBar.classList.contains('away');
    if (!phone.matches || y <= topBar.offsetHeight || d < -3) { if (away) { topBar.classList.remove('away'); setHdr(); } }
    else if (d > 3 && !away) { topBar.classList.add('away'); setHdr(); }
  }, { passive: true });
  window.addEventListener('resize', setHdr);
  setHdr();
  $('move-form').onsubmit = (e) => { e.preventDefault(); submitMove($('move-in').value); };
  $('btn-solution').onclick = showSolution;
  $('btn-next').onclick = nextPuzzle;
  $('moves').onclick = (e) => { const m = e.target.closest('.m.click'); if (m) showPly(Number(m.dataset.i)); };
  $('rv-first').onclick = () => showPly(0);
  $('rv-prev').onclick = () => pzAn.prev();
  $('rv-next').onclick = () => pzAn.next();
  $('rv-last').onclick = () => cur && showPly(cur.line.length);
  document.addEventListener('keydown', (e) => {
    if (!cur || $('pane-train').hidden || tuning === 'train') return;
    const inField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName);
    // Typing a move anywhere on the page goes to the move box; Escape clears it.
    if (!cur.done && !inField && !e.metaKey && !e.ctrlKey && !e.altKey && /^[a-hKQRBNOo0-8xX=]$/.test(e.key)) { $('move-in').focus(); return; }
    if (e.key === 'Escape' && e.target.id === 'move-in') { e.target.value = ''; return; }
    if (!cur.done) return;
    const typing = e.target.tagName === 'INPUT' && e.target.value;
    if (typing || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); pzAn.prev(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); pzAn.next(); }
    else if (e.key === 'Enter' && e.target.tagName !== 'BUTTON' && e.target.id !== 'move-in') { e.preventDefault(); nextPuzzle(); }
  });
  $('st-op-view').onclick = (e) => { const b = e.target.closest('button[data-v]'); if (b) { stView.op = b.dataset.v; renderStats(); } };
  $('st-pl-view').onclick = (e) => { const b = e.target.closest('button[data-v]'); if (b) { stView.pl = b.dataset.v; renderStats(); } };
  $('th-body').onclick = (e) => {
    const b = e.target.closest('button.practice'); if (!b) return;
    settings.themes = [b.dataset.t]; saveSettings();
    showTab('train'); nextPuzzle();
  };
  bindSettings();
  bindData();
  openingsUI = initOpenings({ settings, save: saveSettings, changed: () => changed(true), basePool, filterKey: () => fk().open });
  endgameUI = initEndgames({ settings, save: saveSettings, get progress() { return progress; }, saveProgress, boardLook: lookFor,
    openSettings: () => setTune('endgames', true), closeSettings: () => setTune('endgames', false),
    fetchKept: (url) => fetchKept(url, { offlineOk, cacheName: DATA_CACHE }), installed: isInstalledApp, puzzles: endgamePuzzles });
  if (FEATURES.miniatures) memoUI = initMemo({ settings, save: saveSettings, get progress() { return progress; }, saveProgress, boardLook: lookFor, layout: memoLayout });
  playUI = initPlay({ settings, save: saveSettings, get progress() { return progress; }, saveProgress, boardLook: lookFor,
    closeSettings: () => setTune('games', false), layout: gamesLayout });
  drillsUI = initDrills({ settings, save: saveSettings, get progress() { return progress; }, saveProgress, boardLook: lookFor });
  runsUI = initRuns({ settings, save: saveSettings, get progress() { return progress; }, saveProgress, boardLook: lookFor,
    puzzles: () => RUNS, seen: () => ({ has: (id) => seen.has(id) || seenB.has(id) }),
    weight: (p) => store.weight(p), more: () => refillRuns(true),
    short: (mode, rating) => { if (!sourcesOf(mode).some((p) => store.left(p))) runningLow(mode, rating); } });
  installUI = initInstall();
  guideUI = initGuide({ settings, save: () => save(KEY_S, settings), saveChoice: saveSettings,
    loggedIn: () => isOn('lichessLogin') && !!loadAuth() });
  // the ? on each page: its guide again
  for (const b of document.querySelectorAll('.guide-btn')) b.onclick = () => guideUI.open(currentTab);
  $('guide-reset').onclick = () => {
    guideUI.reset();
    const m = $('guide-msg'); m.textContent = 'Done: every page shows its guide again the first time you open it.'; m.className = 'feedback good';
  };
  feedbackUI = initFeedback({ build: `${VERSION}${isBeta() ? ' beta' : ''}` });   // the version number goes with feedback
  $('op-plies').oninput = (e) => showOpBin(opStops()[Number(e.target.value)]);
  $('op-plies').onchange = (e) => { settings.opBin = opStops()[Number(e.target.value)]; changed(true); };
  $('op-pairs').onchange = (e) => { settings.opPairs = e.target.checked; fixOpBin(); changed(true); };
  $('op-range').onchange = (e) => { settings.opRange = { ...settings.opRange, on: e.target.checked }; changed(true); };
  for (const k of ['lo', 'hi']) {
    $(`op-${k}`).oninput = () => { paintDual('op'); showOpBin(settings.opBin, readDual('op')); };
    $(`op-${k}`).onchange = () => { settings.opRange = { ...settings.opRange, ...readDual('op') }; changed(true); };
  }
  $('round-pop-go').onclick = () => { hideRoundPop(); nextPuzzle(); };
  $('round-pop-x').onclick = hideRoundPop;
  $('round-pop').onclick = (e) => { if (e.target.id === 'round-pop') hideRoundPop(); };
  $('op-view-seg').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    settings.opView = b.dataset.v; saveSettings(); renderOpView();
    if (cur && cur.mode === 'opening' && !cur.rated && !cur.done) startPuzzle(cur.p, cur.N);   // fresh puzzle: switch view now
    else { syncBoards(); renderRating(); }
  };
}
let openingsUI = null, endgameUI = null, memoUI = null, playUI = null, drillsUI = null, runsUI = null, installUI = null, guideUI = null, feedbackUI = null;

// Narrow layout (board above the panel, as on phones): the move box, result and buttons of the
// endgame trainer and of Maia games go right under the section's top line instead of below the move list.
// Games in a mode without a board ("noboard" layout) keep them below the move list on every screen.
const stacked = window.matchMedia('(max-width: 899px)');
function placePlayControls() {
  for (const k of ['eg', 'pl']) {
    const under = stacked.matches && !(k === 'pl' && $('layout').classList.contains('noboard'));
    const el = $(`${k}-play`), to = $(`${k}-play-${under ? 'under' : 'side'}`);
    if (el && to && el.parentElement !== to) {
      const focused = el.contains(document.activeElement) ? document.activeElement : null;
      to.append(el);
      focused?.focus({ preventScroll: true });
    }
  }
}
stacked.addEventListener?.('change', placePlayControls);
placePlayControls();
// Memorisation has a board only while a game is open (src/memo.js).
function memoLayout() {
  if (currentTab !== 'memo') return;
  $('layout').classList.toggle('noboard', !memoUI?.hasBoard());
  syncBoards();
}
// Games vs Maia: the legal-moves and keyboard modes hide the board while you play (src/play.js).
function gamesLayout() {
  if (!playUI || currentTab !== 'games') return;
  const nb = !playUI.hasBoard();
  if ($('layout').classList.contains('noboard') === nb) return;
  $('layout').classList.toggle('noboard', nb);
  placePlayControls();
}

// Move lists stay as space-separated text (hs, ss, st) and are split only when a puzzle
// is played: with ~60k puzzles that halves memory use and load time on phones.
class Puzzle {
  get hidden() { return this._h || (this._h = this.hs.split(' ')); }
  get solution() { return this._s || (this._s = this.ss.split(' ')); }
  get start() { return this.st ? this.st.split(' ') : []; }
  get eg() { return this._eg ?? (this._eg = this.themes.includes('endgame')); }   // endgame side of the Middlegame share
  /** Lichess's phase tag: 'm' middlegame, 'o' opening, 'e' endgame (Blind tactics' phase mix). */
  get ph() { return this._ph ?? (this._ph = this.themes.includes('endgame') ? 'e' : this.themes.includes('opening') ? 'o' : 'm'); }
}
// puzzles.json comes in two shapes: version 1 (one object per puzzle, readable) and
// version 2 (compact rows with shared theme/opening tables, for the hosted app).
function decodePuzzles(data) {
  const make = (o) => Object.assign(new Puzzle(), o);
  if (data.version !== 2) {
    return data.puzzles.map(({ hidden, solution, start, bookMin, ...o }) => make({ ...o, hs: hidden.join(' '),
      hlen: hidden.length, ss: solution.join(' '), st: (start || []).join(' '), bm: bookMin ?? null }));
  }
  // Rows are read by field name (data.fields), so a file can leave out what it doesn't have (the
  // Blind storm + streak pool: no game info, no opening).
  const { themes, openings = [], tags = [] } = data;
  const F = {};
  (data.fields || V2_FIELDS).forEach((n, i) => { F[n] = i; });
  const at = (r, n, d) => (F[n] === undefined || r[F[n]] == null ? d : r[F[n]]);
  const themeLists = new Map();   // many puzzles share the same theme set
  return data.rows.map((r) => {
    const ti = at(r, 'themes', []), tk = ti.join(',');
    let th = themeLists.get(tk);
    if (!th) { th = ti.map((i) => themes[i]); themeLists.set(tk, th); }
    const hs = at(r, 'hidden', ''), tg = at(r, 'openingTags', []);
    let hlen = hs ? 1 : 0; for (let i = 0; i < hs.length; i++) if (hs.charCodeAt(i) === 32) hlen++;   // 0 = opening-only puzzle
    return make({ id: r[F.id], fen: r[F.fen], hs, hlen, ss: at(r, 'solution', ''),
      color: at(r, 'color', 'w') === 'w' ? 'white' : 'black', rating: at(r, 'rating', 1500), rd: at(r, 'rd', null),
      popularity: at(r, 'popularity', null), plays: at(r, 'plays', null), themes: th,
      opening: F.opening === undefined ? '' : openings[r[F.opening]] ?? '', eco: at(r, 'eco', ''), game: at(r, 'game', ''),
      ply: at(r, 'ply', 0), speed: at(r, 'speed', ''), clock: at(r, 'clock', ''), date: at(r, 'date', ''),
      blundererRating: at(r, 'blundererRating', null), solverRating: at(r, 'solverRating', null),
      openingTags: tg.length ? tg.map((i) => tags[i]) : [], st: at(r, 'start', ''), oc: at(r, 'openingOnly', 0), bm: at(r, 'bookMin', null) });
  });
}
// The fields of a version-2 row, for files written before they listed them
const V2_FIELDS = ['id', 'fen', 'hidden', 'solution', 'color', 'rating', 'rd', 'popularity', 'plays', 'themes', 'opening', 'eco',
  'game', 'ply', 'speed', 'clock', 'date', 'blundererRating', 'solverRating', 'openingTags', 'start', 'openingOnly', 'bookMin'];

// Installable/offline only where service workers are allowed (not inside previews).
const offlineOk = (() => { try { return 'serviceWorker' in navigator && window.isSecureContext && window.top === window.self; } catch { return false; } })();
function registerOffline() {
  try {
    if (offlineOk) {
      const sw = navigator.serviceWorker;
      // A new version installs itself in the background and takes over (sw.js); this page still
      // runs the old code, so say so: a dot on the settings gear and a "load it" box in Settings.
      // On the very first visit there is no old version (no controller yet): nothing to announce.
      const hadController = !!sw.controller;
      sw.addEventListener('controllerchange', () => { if (hadController) updateReady(); });
      sw.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
        // phones keep the app open for days: look for a new version when it comes back to the
        // front (at most every 10 minutes) and once an hour while it is in use
        let last = Date.now();
        const check = (force) => {
          if (!force && Date.now() - last < 10 * 60e3) return;
          last = Date.now();
          reg.update().catch(() => {});
        };
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(false); });
        setInterval(() => { if (document.visibilityState === 'visible') check(true); }, 60 * 60e3);
      }).catch(() => {});
    }
  } catch { /* not available here */ }
}

function updateReady() {
  document.querySelector('.tabs [data-tab="settings"]')?.classList.add('has-update');
  const box = $('update-box');
  if (!box) return;
  const tap = window.matchMedia?.('(pointer: coarse)').matches ? 'tap' : 'click';
  box.textContent = `New update ready: ${tap} to load it`;
  box.hidden = false;
}

// ----------------------------------------------------------- puzzle parts --
// The puzzles come in parts (src/puzzlestore.js, tools/split_puzzles.mjs): Visualisation tactics and
// Opening first load the starter set and the parts of their pools this device fetched before; Blind
// tactics and Blind storm / streak have pools of their own (bt, br) and load the parts of theirs it
// fetched before, at first part 1. refill() fetches the next part of a pool when you run low on fresh
// puzzles near your rating. A visitor who only reads the home page, plays endgames or games, or does
// drills downloads no puzzles (Endgames fetch their own position parts: src/endgame.js). Every file is kept in the offline copy, so it downloads once.
// The installed app gets the first part of every pool at start and fetches the next part early (see
// refill), so it rarely runs out offline. Automated browsers (the tests) load every part at once,
// unless localStorage 'bt.test.parts' is set (test-parts.mjs).
const DATA_CACHE = 'bt-data';   // the same name as in sw.js
const store = createStore({ indexUrl: typeof __PUZZLE_INDEX__ !== 'undefined' ? __PUZZLE_INDEX__ : 'puzzles/index.json',
  decode: decodePuzzles, offlineOk, cacheName: DATA_CACHE, say: (t) => loadingMsg(t) });
const testAll = () => { try { return !!navigator.webdriver && !localStorage.getItem('bt.test.parts'); } catch { return false; } };
const puzzlesLoading = {}, isIn = { main: () => PUZZLES.length > 0, bt: () => BLIND.length > 0, br: () => RUNS.length > 0 };
/** Resolves true once the puzzles of a kind (kindOf) are in (at once if they are), false if they
 *  couldn't load. 'main': the starter set and the visualisation / opening parts this device had;
 *  'bt', 'br': a blind pool (the parts this device had; at first part 1). */
function ensurePuzzles(kind = 'main') {
  if (isIn[kind]()) return Promise.resolve(true);
  if (!puzzlesLoading[kind]) {
    // old results need every visualisation and opening puzzle once (upgradeWithPuzzles)
    const go = kind === 'main' ? store.start({ all: testAll() || needsPuzzleUpgrade() }) : store.open(kind, { all: testAll() });
    puzzlesLoading[kind] = go.then(() => { puzzlesIn(kind); return true; }, (err) => {
      puzzlesLoading[kind] = null;   // the next puzzle page tries again
      loadingMsg(`Couldn't load the puzzles (${err.message}).`);
      return false;
    });
  }
  return puzzlesLoading[kind];
}
/** Every part (old results from an old backup). */
function ensureAllPuzzles() {
  return ensurePuzzles().then((ok) => ok && store.loadAll().then(() => { puzzlesAdded(); return true; }, () => false));
}
function loadingMsg(text) { if (!cur) $('status').textContent = text; runsUI?.loading(text); }
// The first puzzles of a kind are in: fill in what was waiting for them.
function puzzlesIn(kind) {
  puzzlesAdded();
  if (!cur && kindOf() === kind) nextPuzzle();
  if (kind === 'br') runsUI.ready();   // Blind storm / streak opened before the puzzles were in
  if (isInstalledApp()) keepAhead();
}
// More puzzles are in (the first ones or a part): lists, counts and caches follow.
function puzzlesAdded() {
  // new arrays: every cache keyed on a list starts over
  const main = [], blind = [], runs = [];
  for (const p of store.list) (p.pools[0] === 'bt' ? blind : p.pools[0] === 'br' ? runs : main).push(p);
  PUZZLES = main; BLIND = blind; RUNS = runs;
  if (store.allLoaded && needsPuzzleUpgrade()) upgradeWithPuzzles();
  renderOpView();
  if (tuning === 'train' || currentTab === 'settings') renderSettings();
}
// The pools a mode's puzzles come from, in the order their parts are fetched. Visualisation tactics
// with up to 10 hidden plies play the 1–10 pool first (the deep puzzles stay for deep training);
// Opening the 11–20 ply pool only for those lengths (5–10 are all in the starter set); the blind
// modes their own pools.
function sourcesOf(mode = trainMode) {
  if (mode === 'opening') return (opLengths() || [OP_MAX]).some((n) => n >= 11) ? ['ol'] : [];
  if (mode === 'blind') return ['bt'];
  if (mode === 'storm' || mode === 'streak') return ['br'];
  return Math.min(...tacticsNs()) <= 10 ? ['vs', 'vl'] : ['vl'];
}
const complete = (mode) => sourcesOf(mode).every((p) => store.complete(p));
// A count over puzzles of partly loaded pools: each puzzle counts with its weight (rare themes are all
// in part 1). Exact once the pools are complete; else shown as "about …".
const weightIn = (mode) => (mode === 'opening' ? (p) => store.weight(p, p.ply <= 10 ? 'os' : 'ol') : (p) => store.weight(p));
function est(arr, mode = trainMode, exact = complete(mode)) {
  if (exact) return { n: arr.length, about: false };
  const w = weightIn(mode);
  let s = 0;
  for (const p of arr) s += w(p);
  return { n: Math.round(s), about: s > arr.length + 0.5 };
}
const fmtEst = ({ n, about }) => (about ? `about ${(n >= 100 ? Number(n.toPrecision(2)) : n).toLocaleString()}` : n.toLocaleString());
const pickWeighted = (arr) => {
  let s = 0;
  const wt = weightIn(trainMode), w = arr.map((p) => (s += wt(p)));
  const x = Math.random() * s;
  return arr[Math.max(0, w.findIndex((v) => v > x))];
};
// Refill: fewer than REFILL fresh puzzles near your rating with your settings, and the next part of
// one of the mode's pools should add some of them (store.gain; the first such pool in the mode's
// order). The installed app fetches early, while about one part's worth is left, so it has a part in
// hand offline.
const REFILL = 30, NEAR = 200, GAIN = 5;
let refilling = null;
function refill(mode = trainMode) {
  if (refilling || !puzzlesOf(mode).length || !['tactics', 'blind', 'opening'].includes(mode) || mode !== trainMode) return refilling;
  const pools = sourcesOf(mode).filter((p) => store.left(p));
  if (!pools.length) { checkLow(mode); return null; }
  const c = candidates();
  if (!c) return null;
  const { P, isFresh, target } = c;
  const near = P.filter((p) => !target || Math.abs(p.rating - target(p)) <= NEAR);
  const fresh = near.filter(isFresh).length;
  const parts = sourcesOf(mode).reduce((s, p) => s + store.loaded(p) + store.left(p), 0) || 1;
  const need = REFILL + (isInstalledApp() ? Math.round(est(near, mode).n / parts) : 0);
  if (fresh >= need) return null;
  const pool = pools.find((p) => store.gain(p, near) >= GAIN);
  if (!pool) return null;
  refilling = store.more(pool).then(() => { refilling = null; puzzlesAdded(); refill(mode); }, () => { refilling = null; });
  return refilling;
}
// Running low for good: every part of the mode's pools is here and still fewer than REFILL fresh
// puzzles near your rating, with settings that don't narrow the puzzles down (no themes or opening,
// either side, at least the usual player range): the usage count tells the daily check, at most once
// a day per mode (src/counter.js), so puzzles can be added there. Storm and streak: a step of the curve
// without enough fresh puzzles for a run (runs.js short).
function checkLow(mode) {
  const k = fk(mode);
  if (!lowWanted(mode) || settings[k.themes]?.length || settings[k.open] || (k.side && settings[k.side] !== 'any')
    || settings[k.bmin] > DEFAULTS.bmin || settings[k.bmax] < DEFAULTS.bmax) return;
  const c = candidates();
  if (!c || !c.target) return;   // (a custom rating range: your own choice)
  const { P, isFresh, target } = c;
  const near = P.filter((p) => Math.abs(p.rating - target(p)) <= NEAR);
  if (near.filter(isFresh).length < REFILL) runningLow(mode, target(near[0] || P[0]));
}
/** Storm and streak: a step of the curve with fewer than twice its puzzles fresh fetches a part. */
function refillRuns(low) {
  if (refilling || !low) return;
  const pool = sourcesOf('storm').find((p) => store.left(p));
  if (!pool) return;
  refilling = store.more(pool).then(() => { refilling = null; puzzlesAdded(); }, () => { refilling = null; });
}
// Endgames take their positions from the endgame puzzles of the batches this device has (src/endgame.js):
// every kind of puzzles it downloaded before (from the offline copy), else the smallest batch (Blind
// storm's starter part: 87 KB, 332 endgames); running low, the next part of a pool, those already in use
// first, in order of endgames per kilobyte.
const EG_POOLS = ['br', 'vl', 'vs', 'bt'];
const endgamePuzzles = {
  list: () => store.list,
  files: () => store.loadedFiles(),
  some: async () => {
    const kinds = await store.usedKinds().catch(() => []);
    if (!kinds.length && !store.list.length) kinds.push('br');
    await Promise.all(kinds.map((k) => ensurePuzzles(k)));
  },
  left: () => EG_POOLS.some((p) => store.left(p)),
  /** The next part for Endgames; resolves with 1, or 0 if there's none left. */
  more: () => {
    const pool = EG_POOLS.find((p) => store.loaded(p) && store.left(p)) || EG_POOLS.find((p) => store.left(p));
    return pool ? store.more(pool).then(() => { puzzlesAdded(); return 1; }) : Promise.resolve(0);
  },
};
/** The installed app: the first part of every pool, and Stockfish, kept for offline use (the blind
 *  pools: their starter part and the first full one; the endgame notes of those). */
function keepAhead() {
  const want = { vs: 1, vl: 1, ol: 1, bt: 2, br: 2 };
  const first = Object.keys(want).filter((p) => store.loaded(p) < want[p] && store.left(p));
  (async () => {
    for (const p of first) { try { while (store.loaded(p) < want[p] && store.left(p)) await store.more(p); } catch { return; } }
    if (first.length) puzzlesAdded();
    refill();
    endgameUI?.keepAhead();
    keepStockfish(keepForOffline);   // from jsDelivr when it can (sw.js keeps it), else this host's copy
  })();
}
/** The installed app keeps a file of the offline copy's on-demand list (sw.js) at hand. */
async function keepForOffline(url) {
  if (!offlineOk) return;
  try { const c = await caches.open(DATA_CACHE); if (!(await c.match(url))) await c.add(url); } catch { /* next launch */ }
}

async function init() {
  if (window.__vcLeaving) return;   // redirect.js is taking this page to visuallychess.org
  if (addressKind(location.hostname) === 'old' && !movedNotice()) return;
  registerOffline();
  renderFilterNote();
  bind();
  applyBoardLook();
  applyKeypad();
  renderRating();
  // the page a link names (visuallychess.org/install, src/links.js); else the page used last; the home page on a first visit
  let last = null;
  try { last = localStorage.getItem(KEY_TAB); } catch { /* storage off */ }
  const linked = addressTarget(location);
  if (!linked || linked.tab === last) loadTrail();   // a link elsewhere: Stats/Settings close to Home, not to the last visit's pages
  if (!openLink(linked)) showTab(last || 'home');
  // Results from old versions need the puzzle file once (upgradeWithPuzzles); sync waits for that,
  // so the other devices get them upgraded.
  const before = needsPuzzleUpgrade() ? ensurePuzzles() : Promise.resolve();
  // The installed app: what it needs offline (the starter set and a part of every pool, then
  // Stockfish, 1.8 MB: puzzlesIn → keepAhead)
  if (isInstalledApp()) ensurePuzzles();
  // results saved in an older format: save them in today's
  if (load(KEY_P, null)?.v !== progress.v && progress.attempts.length + progress.endgames.length > 0) save(KEY_P, progress);
  renderBackupNotice();
  // Settings → Version and Advanced (the beta version)
  initRelease({ synced: () => isOn('lichessLogin') && !!loadAuth() && sync.state.on, saveBackup: () => saveBackup('auto') });
  // the anonymous usage count, and Settings → Advanced → "Don't count this device"
  initCounter({ firstVisit, installed: isInstalledApp, synced: () => isOn('lichessLogin') && !!loadAuth() && sync.state.on, beta: isBeta });
  $('set-nocount').checked = countingOff();
  $('set-nocount').onchange = (e) => setCountingOff(e.target.checked);
  keepStorage().then((ok) => { storageKept = ok; });
  await before;
  if (isOn('lichessLogin')) syncAndSay();   // what the other devices added while this one was closed
}
// The old address (src/address.js). Results stored here belong to it and don't move to
// visuallychess.org by themselves, so the page says how to take them along before anything else;
// with nothing to take, it just goes. "Stay here for now" lasts until this tab is closed.
const KEY_MOVED_LATER = 'bt.movedLater';   // sessionStorage
let movedRender = null;   // while the screen is up: redraw it when the sync state changes
function movedNotice() {
  if (resultsTotal() + (settings.savedLines || []).length === 0) { location.replace(homeUrl()); return false; }
  try { if (sessionStorage.getItem(KEY_MOVED_LATER)) return true; } catch { /* storage off */ }
  const synced = () => isOn('lichessLogin') && !!loadAuth() && sync.state.configured && sync.state.on;
  // logged in and the last sync went through: a Lichess login on the new address brings the results
  // back; otherwise (also when the sync failed) the backup file is the way
  const render = () => {
    if ($('moved').hidden && movedRender) return;
    const on = synced(), { at, err } = sync.state, ok = on && !err;
    const who = on ? `You're logged in with Lichess as ${loadAuth().username}` : '';
    $('moved-synced').hidden = !on;
    $('moved-synced').textContent = !on ? '' : ok
      ? `${who}, and your results are synced${at ? ` (last sync: ${ago(at)})` : ''}. Log in with Lichess on visuallychess.org and they come back there.`
      : `${who}, but the last sync didn't go through, so save a backup file to be safe.`;
    $('moved-file').hidden = ok;
    $('moved-app').hidden = !isInstalledApp();
    $('moved-save').classList.toggle('primary', !ok);
    $('moved-go').classList.toggle('primary', ok);
  };
  const msg = (t, kind = '') => { const m = $('moved-msg'); m.textContent = t; m.className = `feedback ${kind}`.trim(); };
  $('moved-save').onclick = async () => {
    if (!(await saveBackup('auto'))) { msg('Not saved: the share sheet was closed.', 'bad'); return; }
    msg('Saved. On visuallychess.org: Settings → Backup & other devices → Open backup file → Merge.', 'good');
    $('moved-save').classList.remove('primary');
    $('moved-go').classList.add('primary');
  };
  $('moved-go').onclick = async () => {
    // logged in: send the newest results first (at most a few seconds), so they are there to come back
    if (synced()) { msg('Syncing your latest results…'); await Promise.race([sync.now().catch(() => {}), new Promise((r) => setTimeout(r, 5000))]); }
    location.href = homeUrl({ pathname: '/', search: '', hash: '' });
  };
  $('moved-later').onclick = () => {
    try { sessionStorage.setItem(KEY_MOVED_LATER, '1'); } catch { /* storage off */ }
    $('moved').hidden = true;
  };
  render();
  movedRender = render;
  $('moved').hidden = false;
  $('moved-go').focus();
  return true;
}
// Results saved before 9 December 2026 (or read from an old backup) take their RD, themes and game
// length from the puzzle file, once: everything since stores them in the result itself, so Stats,
// sync and backups never need the puzzles. KEY_UPG: the warm-up step below has run on this device
// (the 4-ply results of early 2026 stay on "o:board:w" for good, so they alone don't ask again).
const KEY_UPG = 'bt.v1.upgraded';
const WARM = /^o:[a-z]+:w$/, OLD_SHORT_KEY = /^o:[a-z]+:[1-4]$/;
function needsPuzzleUpgrade() {
  let warmDone = false;
  try { warmDone = !!localStorage.getItem(KEY_UPG); } catch { /* storage off */ }
  return progress.attempts.some((a) => a.prd == null || a.th == null || (!warmDone && WARM.test(a.h)))
    || Object.keys(progress.ratings).some((k) => OLD_SHORT_KEY.test(k));
}
function upgradeWithPuzzles() {
  let changed = false, again = false;
  for (const a of progress.attempts) {
    if (a.prd == null) { a.prd = puzzleRd(a.id) || PUZZLE_RD; changed = again = true; }
    if (a.th == null) { a.th = puzzleById(a.id)?.themes || []; changed = true; }
  }
  // 9 December 2026: no more warm-up rating; its results (5–8 plies) go back to their own length,
  // known from the puzzle. Old 1–4 ply tracks were renamed by normaliseProgress. Recalculate once.
  if (progress.attempts.some((a) => WARM.test(a.h) && puzzlePly(a.id) >= 5)
    || Object.keys(progress.ratings).some((k) => OLD_SHORT_KEY.test(k))) again = true;
  if (again) { progress = deriveRatings(progress, { puzzleRd, puzzlePly }); changed = true; }
  try { localStorage.setItem(KEY_UPG, '1'); } catch { /* storage off */ }
  if (changed) { save(KEY_P, progress); renderRating(); if (currentTab === 'stats') renderStats(); }
}
init();

// Read-only hook for automated tests.
window.__bt = { showTab: (t) => showTab(t), puzzles: (kind = 'main') => ensurePuzzles(kind),
  get parts() { return { loaded: Object.fromEntries(['vs', 'vl', 'os', 'ol', 'bt', 'br'].map((x) => [x, store.loaded(x)])), all: store.allLoaded, busy: !!refilling || store.busy(), n: PUZZLES.length, blind: BLIND.length, runs: RUNS.length }; }, weight: (id) => store.weight(store.byId.get(id)),
  refill: () => refill(), morePuzzles: (pool) => store.more(pool).then(puzzlesAdded), tune: (sec, on = true) => setTune(sec, on), get tab() { return currentTab; }, choose: () => choosePuzzle(), get cur() { return cur; }, get board() { return cg; }, get progress() { return progress; }, pool, get eg() { return endgameUI?.state; }, get egParts() { return endgameUI?.parts; }, puzzleById: (id) => { const p = store.byId.get(id); return p && { themes: p.themes, pools: p.pools }; }, egStart: (p) => endgameUI?.start(p), egNew: () => endgameUI?.next(), get memo() { return memoUI?.state; }, get pl() { return playUI?.state; }, maia, sfBest: (fen) => new Engine().search(fen, 'depth 6').then((r) => r.best), get drills() { return drillsUI; }, get runs() { return runsUI; }, get guide() { return guideUI; } };
