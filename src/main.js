// visuallychess — app logic.
// Board stays at the position N plies before the puzzle; the user visualises the
// listed moves and types the solution in algebraic notation.
import { makeBoard, setInputPrefs } from './board.js';
import { blindInput } from './blindinput.js';
import { Chess } from 'chess.js';
import { glicko2 } from './glicko2.js';
import { themeName } from './themes.js';
import { initOpenings, openingMatches, describeFilter } from './openings.js';
import { initEndgames } from './endgame.js';
import { initGames } from './games.js';
import { createAnalysis } from './analysis.js';
import { initPlay } from './play.js';
import { FEATURES, parkFeatures } from './features.js';
import { maia } from './maia.js';
import { net } from './net.js';
import { interpret, sameMove, normalise, resolveMove, isPromotion } from './notation.js';
import { normaliseProgress, mergeProgress, deriveRatings, newId, makeBackup, readBackup, compare, counts,
  unionSavedLines, NEW_RATING, provisional, PUZZLE_RD } from './progress-model.js';
import { loadMeta, saveMeta, backupFileName, canShareFile, shareFirst, downloadFile, shareFile, keepStorage,
  backupStatus, ago, REMIND_EVERY } from './backup.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
parkFeatures();   // hide the parts of parked features (src/features.js)

// ------------------------------------------------------------------ storage --
const KEY_S = 'bt.v1.settings', KEY_P = 'bt.v1.progress';
const DEFAULTS = { plies: 6, diff: '0', rmin: 1000, rmax: 2000, bmin: 1500, bmax: 3200, close: false,
  themes: [], board: 'brown', coords: true, keypad: false, moveRows: 'pairs',
  side: 'any', openFilter: null, savedLines: [], rep: null, opView: 'board', opPlies: 12, offline: false,
  oppArrow: true,     // blindfold boards: arrow for the opponent's last move
  engineOn: false,    // after a puzzle or game: Stockfish's best moves + evaluation (switch under the board)
  engineLines: 1,     // how many of its best lines (1–3)
  dragMoves: true,    // moves by dragging on the board (Settings → Board & input; typing always works)
  clickMoves: true,   // moves by clicking two squares
  bookMin: 100 };     // Opening training: leave out games whose rarest move in the first 6 plies was
                      // chosen in fewer than this share of Lichess games from that position
                      // (hundredths of a percent: 0 = off, 50, 100 = 1 %, 200; pipeline `book`)
function load(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch { return fallback; }
}
// keys starting with _ are derived caches and are not saved
function save(key, val) { try { localStorage.setItem(key, JSON.stringify(val, (k, v) => (k.startsWith('_') ? undefined : v))); } catch { /* storage off */ } }
let settings = { ...DEFAULTS, ...load(KEY_S, {}) };
if (typeof settings.opening === 'string') {   // v0.2 stored a family name here
  if (settings.opening) settings.openFilter = { kind: 'family', name: settings.opening };
  delete settings.opening;
}
// "My games" is parked: an opening filter made from imported games no longer applies (the imported
// list itself stays in the settings, ready for when the feature comes back).
if (!FEATURES.gameImport && settings.openFilter?.kind === 'rep') settings.openFilter = null;
// Progress format 2 (see progress-model.js): every result has an id, so copies from several
// devices or tabs can be merged. meta = this browser's id, last backup, when settings changed.
let progress = normaliseProgress(load(KEY_P, null));
const meta = loadMeta();
const saveSettings = () => { save(KEY_S, settings); meta.settingsAt = Date.now(); saveMeta(meta); };
net.offline = !!settings.offline;
const saveProgress = () => { save(KEY_P, progress); renderBackupNotice(); };
// Another tab of the app saved progress: merge it in, so neither tab overwrites the other's results.
window.addEventListener('storage', (e) => {
  if (e.key !== KEY_P || !e.newValue) return;
  try {
    const theirs = normaliseProgress(JSON.parse(e.newValue));
    const merged = mergeProgress(progress, theirs, { puzzleRd });
    const missingThere = compare(theirs, merged).changed;
    if (compare(progress, merged).changed) setProgress(merged, false);
    if (missingThere) save(KEY_P, progress);
  } catch { /* ignore a damaged copy */ }
});
let seen = new Set(progress.attempts.map((a) => a.id));

// Training modes share the puzzle panel: 'tactics' (N hidden plies) and 'opening'
// (the whole game from move 1, with a board view of your choice). Each has its own rating track.
let trainMode = 'tactics', currentTab = 'train';
const curByMode = { tactics: null, opening: null };
const OP_VIEWS = { board: 'starting position', empty: 'empty board', none: 'no board' };
const OP_MAX = 20, OP_MIN = 4;   // opening puzzles start within 20 plies (the shortest in the data: 4)
// Opening ratings are kept per board view and per game length (like Tactics per hidden plies):
// "o:board:12". Ratings from before December 2026 have no length ("o:board", all lengths mixed).
const trackKey = () => (trainMode === 'opening' ? `o:${settings.opView}:${settings.opPlies}` : settings.plies);
function trackLabel(k) {
  const [o, view, n] = String(k).split(':');
  if (o !== 'o' || !view) return `${k} plies`;
  return `Opening · ${OP_VIEWS[view] || view} · ${n ? `${n} plies` : 'mixed lengths'}`;
}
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

const applyInputPrefs = () => setInputPrefs({ drag: settings.dragMoves !== false, click: settings.clickMoves !== false });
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
function lookFor(el) {
  el.classList.remove('t-blue', 't-green', 't-grey');
  if (settings.board !== 'brown') el.classList.add('t-' + settings.board);
  el.classList.toggle('coords', settings.coords);
}
function applyBoardLook() { applyInputPrefs(); document.body.classList.toggle('compact-moves', settings.moveRows === 'compact'); lookFor(boardEl); for (const id of ['eg-board', 'gm-board', 'pl-board']) { const el = document.getElementById(id); if (el) lookFor(el); } }

// ------------------------------------------------------------------ puzzles --
let PUZZLES = [];
let cur = null;   // current puzzle state

// Opening mode: opPlies = length of the game to visualise (plies from move 1, up to and including
// the blunder); 0 = any length up to 20.
// Only games that are clean from move 1 up to the blunder (no mistake by either side in Lichess's
// analysis): p.oc = 1 opening-only puzzle, 2 tactics puzzle that is also in the opening set
// (pipeline `openings` + `pack`). Older puzzle files without p.oc: the tactics window must reach move 1.
const wholeGameClean = (p) => p.ply <= OP_MAX && (p.oc !== undefined ? p.oc > 0 : (p.hlen === 0 || p.hlen >= p.ply));
// "Skip unusual openings" (Settings → Openings): p.bm = share of the game's rarest move among its
// first 6 plies, in hundredths of a percent (Lichess explorer, 1600–2500, blitz to classical).
// Puzzles without it (older puzzle files) always count.
const BOOK_STEPS = [[0, 'Off'], [50, '0.5%'], [100, '1%'], [200, '2%']];
const bookOk = (p) => !settings.bookMin || p.bm == null || p.bm >= settings.bookMin;
function pool(h = settings.plies, useRange = settings.diff === 'custom', ignoreOpening = false, opPlies = settings.opPlies) {
  const sel = new Set(settings.themes);
  const opening = trainMode === 'opening';
  return PUZZLES.filter((p) => (opening ? wholeGameClean(p) && bookOk(p) && (!opPlies || p.ply === opPlies) : p.hlen >= h)
    && p.blundererRating >= settings.bmin && p.blundererRating <= settings.bmax
    && (!settings.close || Math.abs(p.blundererRating - p.solverRating) <= 120)
    && (settings.side === 'any' || p.color === settings.side)
    && (ignoreOpening || openingMatches(p, settings.openFilter, settings.rep))
    && (!sel.size || p.themes.some((t) => sel.has(t)))
    && (!useRange || (p.rating >= settings.rmin && p.rating <= settings.rmax)));
}
// everything except the opening filter: what the opening counts are based on
const basePool = () => pool(settings.plies, settings.diff === 'custom', true);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

function choosePuzzle() {
  let P = pool();
  const fresh = P.filter((p) => !seen.has(p.id));
  if (fresh.length) P = fresh;
  if (!P.length) return null;
  if (settings.diff === 'custom') return pick(P);
  const target = ratingFor(trackKey()).r + Number(settings.diff);
  for (let w = 100; ; w += 100) {
    const near = P.filter((p) => Math.abs(p.rating - target) <= w);
    if (near.length) return pick(near);
  }
}

function startPuzzle(p) {
  const opening = trainMode === 'opening';
  let ch, sans;
  if (opening) { ch = new Chess(); sans = p.start; }
  else {
    const hh = Math.min(settings.plies, p.hidden.length);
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
    view: null, t0: Date.now(), mode: trainMode, track: trackKey(), result: null };
  curByMode[trainMode] = cur;
  $('move-in').value = '';
  setFeedback('');
  $('btn-next').hidden = true;
  $('btn-solution').hidden = false;
  $('btn-solution').disabled = false;
  $('review').hidden = true;
  $('r-delta').textContent = '';
  cg.set({ fen: blindFen(), orientation: p.color, lastMove: undefined, check: false, animation: { enabled: false } });
  cg.set({ animation: { enabled: true } });
  syncBoards();
  renderStatus();
  renderMoves();
  renderInfo();
  renderRating();
  renderFilterNote();
  if (!settings.keypad) $('move-in').focus({ preventScroll: true });
}

// What the board shows before the puzzle is finished.
const blindFen = () => (cur.mode === 'opening' && settings.opView === 'empty' ? '8/8/8/8/8/8/8/8' : cur.startFen);

function syncBoards() {
  const eg = currentTab === 'endgames', gm = currentTab === 'games';
  const noBoard = !eg && !gm && trainMode === 'opening' && settings.opView === 'none' && cur && !cur.done;
  $('eg-col').hidden = !eg; $('gm-col').hidden = !gm;
  $('pz-board').hidden = eg || gm || noBoard;
  $('pz-none').hidden = !noBoard;
  $('review').hidden = eg || gm || !(cur && cur.done);
  $('pz-an').classList.toggle('off', eg || gm);   // the puzzle's analysis stays with the puzzle board
}

function setTrainMode(m) {
  if (m === trainMode && cur) return;
  trainMode = m;
  pzAn.close();
  pzInput.cancel();
  cur = curByMode[m];
  renderOpView();
  if (!cur) { if (PUZZLES.length) nextPuzzle(); return; }
  // bring back where this mode was
  cg.set({ orientation: cur.p.color });
  if (cur.done) showPly(cur.view ?? cur.line.length);
  else cg.set({ fen: blindFen(), lastMove: undefined, check: false });
  $('btn-next').hidden = !cur.done; $('btn-solution').hidden = cur.done;
  setFeedback(cur.result ? cur.result[0] : '', cur.result ? cur.result[1] : '');
  syncBoards(); renderStatus(); renderMoves(); renderInfo(); renderRating(); renderFilterNote();
}
function renderOpView() {
  $('op-view').hidden = trainMode !== 'opening';
  for (const b of document.querySelectorAll('#op-view-seg button')) b.setAttribute('aria-pressed', String(b.dataset.v === settings.opView));
  if (trainMode !== 'opening' || !PUZZLES.length) return;
  // how many puzzles each game length has, with all the other filters applied
  const per = new Array(OP_MAX + 1).fill(0);
  for (const p of pool(settings.plies, settings.diff === 'custom', false, 0)) per[Math.min(OP_MAX, p.ply)]++;
  opCounts = per;
  $('op-plies').value = settings.opPlies;
  showOpPlies(settings.opPlies);
}
let opCounts = [];
function showOpPlies(n) {
  const left = opCounts[n] || 0;
  $('op-plies-val').textContent = `${n} plies (${pliesText(n)})`;
  $('op-count').textContent = `${left.toLocaleString()} puzzle${left === 1 ? '' : 's'} of this length with your filters`;
}

function nextPuzzle() {
  const p = choosePuzzle();
  if (!p) {
    cur = null;
    $('status').innerHTML = 'No puzzles match your settings. <a href="#" id="go-settings">Change settings</a>';
    $('go-settings').onclick = (e) => { e.preventDefault(); showTab('settings'); };
    $('moves').innerHTML = ''; $('info').innerHTML = '';
    return;
  }
  startPuzzle(p);
}

// ------------------------------------------------------------- move input --

function submitMove(text) {
  if (!cur || cur.busy) return;
  if (cur.done) { if (!text.trim()) nextPuzzle(); return; }
  if (!text.trim()) return;
  const { syntax, cands } = interpret(cur.ch, text);
  if (!syntax) {
    setFeedback('Use algebraic notation, e.g. Nxe5, exd5, O-O, e8=Q', '');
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
  pzInput.cancel();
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
}

// ------------------------------------------------------------------- rating --
function rate(win) {
  if (cur.rated) return;
  cur.rated = true;
  const first = !seen.has(cur.p.id);
  seen.add(cur.p.id);
  const h = cur.track;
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
  progress.attempts.push({ u: newId(now), id: cur.p.id, h, ok: win, t: now, d: first ? delta : null, pr: cur.p.rating, prd, th: cur.p.themes });
  saveProgress();
  cur.delta = first ? delta : null;
  renderRating();
}

// ------------------------------------------------------------------- render --
function setFeedback(text, cls = '') { const f = $('feedback'); f.textContent = text; f.className = 'feedback ' + cls; }

function renderRating() {
  const k = cur?.track ?? trackKey();
  const r = ratingFor(k);
  $('r-plies').textContent = trackLabel(k);
  $('r-val').textContent = fmtRating(r);
  const d = $('r-delta');
  if (cur && cur.delta != null) {
    d.textContent = (cur.delta >= 0 ? '+' : '−') + Math.abs(cur.delta);
    d.className = 'delta ' + (cur.delta >= 0 ? 'up' : 'down');
  } else if (cur && cur.rated) { d.textContent = 'replay, unrated'; d.className = 'delta'; }
}

function renderFilterNote() {
  const parts = [];
  if (settings.themes.length) parts.push(settings.themes.map(themeName).join(', '));
  if (settings.openFilter) parts.push(describeFilter(settings.openFilter, settings.rep));
  if (settings.side !== 'any') parts.push(`solving as ${settings.side}`);
  if (settings.close) parts.push('close ratings');
  const n = $('filter-note');
  n.hidden = !parts.length;
  if (parts.length) {
    n.innerHTML = `<span>Filter: ${esc(parts.join(' · '))}</span><button type="button" id="clear-filter">Clear</button>`;
    $('clear-filter').onclick = () => {
      settings.themes = []; settings.openFilter = null; settings.close = false; settings.side = 'any';
      changed(true);
    };
  }
}

function renderStatus() {
  if (!cur) return;
  const color = cur.p.color, name = color === 'white' ? 'White' : 'Black';
  const dot = `<span class="side-dot" style="background:${color === 'white' ? '#fff' : '#111'}"></span>`;
  if (cur.done) { $('status').innerHTML = `${dot}${cur.failed ? 'Puzzle failed' : 'Puzzle solved'}`; return; }
  $('status').innerHTML = cur.step === 0
    ? (cur.mode === 'opening' ? `${dot}Visualise the game from move 1 (${cur.h} plies), then find the best move for ${name}.`
      : `${dot}Visualise the ${cur.h} moves below, then find the best move for ${name}.`)
    : `${dot}Your move (${name}).`;
}

function renderMoves() {
  const { line, startFen } = cur;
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

function renderInfo() {
  const p = cur.p, done = cur.done;
  const blunderer = p.color === 'white' ? 'Black' : 'White';
  const speed = p.speed ? `${p.speed[0].toUpperCase()}${p.speed.slice(1)} ${esc(p.clock)}` : '';
  let rows = `<dt>Game</dt><dd>${esc(speed)}${p.date ? ' · ' + esc(p.date) : ''}</dd>
    <dt>Players</dt><dd>${blunderer} (blundered) ${p.blundererRating} · ${p.color === 'white' ? 'White' : 'Black'} ${p.solverRating}</dd>
    <dt>Opening</dt><dd>${esc(p.opening || '—')}</dd>`;
  if (done) {
    rows = `<dt>Puzzle</dt><dd><a href="https://lichess.org/training/${encodeURIComponent(p.id)}" target="_blank" rel="noopener noreferrer">#${esc(p.id)}</a> · rating ${p.rating} · ${p.popularity}% liked · ${p.plays.toLocaleString()} plays</dd>`
      + rows
      + `<dt>Source</dt><dd><a href="https://lichess.org/${encodeURIComponent(p.game)}/${p.color}#${p.ply}" target="_blank" rel="noopener noreferrer">View game on Lichess</a></dd>
      <dt>Themes</dt><dd class="themes">${p.themes.map((t) => `<span class="tag">${esc(themeName(t))}</span>`).join('')}</dd>`;
  } else {
    rows += `<dt>Puzzle</dt><dd class="muted">Rating and themes appear once you finish.</dd>`;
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
const pliesText = (n) => (n % 2 ? `${Math.floor(n / 2)}½ moves each` : `${n / 2} move${n === 2 ? '' : 's'} each`);
function renderSettings() {
  $('set-plies').value = settings.plies;
  $('set-plies-val').textContent = `${settings.plies} (${pliesText(settings.plies)})`;
  $('set-diff').value = settings.diff;
  $('custom-range').hidden = settings.diff !== 'custom';
  $('set-rmin').value = settings.rmin; $('set-rmax').value = settings.rmax;
  $('set-bmin').value = settings.bmin; $('set-bmax').value = settings.bmax;
  $('set-close').checked = settings.close;
  $('set-coords').checked = settings.coords;
  $('set-moverows').value = settings.moveRows || 'pairs';
  $('set-lines').value = settings.engineLines || 1; $('set-lines-val').textContent = settings.engineLines || 1;
  $('set-keypad').checked = settings.keypad;
  $('set-drag').checked = settings.dragMoves !== false;
  $('set-click').checked = settings.clickMoves !== false;
  $('set-offline').checked = !!settings.offline;
  $('set-board').innerHTML = Object.entries(SQUARES).map(([k, [l, d]]) =>
    `<button type="button" class="sw" data-v="${k}" aria-pressed="${k === settings.board}" aria-label="${k}"><span style="background:linear-gradient(135deg,${l} 50%,${d} 50%)"></span></button>`).join('');
  $('set-side').innerHTML = [['any', 'Either'], ['white', 'White'], ['black', 'Black']]
    .map(([v, l]) => `<button type="button" data-v="${v}" aria-pressed="${v === settings.side}">${l}</button>`).join('');
  renderBookSetting();
  // themes, with counts in the current ply pool
  const base = PUZZLES.filter((p) => p.hlen >= settings.plies);
  const th = new Map();
  for (const p of base) for (const t of p.themes) th.set(t, (th.get(t) || 0) + 1);
  const sel = new Set(settings.themes);
  $('set-themes').innerHTML = [...th].sort((a, b) => themeName(a[0]).localeCompare(themeName(b[0])))
    .map(([t, n]) => `<button type="button" data-v="${esc(t)}" aria-pressed="${sel.has(t)}">${esc(themeName(t))}<small>${n}</small></button>`).join('');
  $('theme-note').textContent = sel.size ? `${sel.size} selected (puzzles with any of them)` : 'all themes';
  const n = pool().length;
  $('pool-count').textContent = `${n.toLocaleString()} puzzle${n === 1 ? '' : 's'} match` + (settings.diff === 'custom' ? '' : ' (picked near your rating)');
  openingsUI?.render();
}

function renderBookSetting() {
  $('set-book').innerHTML = BOOK_STEPS.map(([v, l]) =>
    `<button type="button" data-v="${v}" aria-pressed="${v === settings.bookMin}">${l}</button>`).join('');
  const all = PUZZLES.filter(wholeGameClean), n = all.filter(bookOk).length;
  const pct = (settings.bookMin / 100).toLocaleString();
  $('book-note').textContent = settings.bookMin
    ? `Opening training leaves out games in which one of the first 3 moves on either side is chosen in fewer than ${pct}% of Lichess games from that position (players rated 1600–2500, blitz to classical).`
      + (all.length ? ` ${n.toLocaleString()} of ${all.length.toLocaleString()} opening games.` : '')
    : `Opening training shows every game, however unusual its first moves.`
      + (all.length ? ` ${all.length.toLocaleString()} opening games.` : '');
}

function changed(restartIfFresh) {
  saveSettings();
  renderOpView();
  renderFilterNote();
  renderSettings();
  renderRating();
  applyBoardLook();
  applyKeypad();
  if (!cur && PUZZLES.length) { nextPuzzle(); return; }
  if (restartIfFresh && cur && !cur.rated && !cur.done) {
    if (pool().includes(cur.p)) startPuzzle(cur.p);
    else nextPuzzle();
  }
}

function bindSettings() {
  $('set-plies').oninput = (e) => { $('set-plies-val').textContent = `${e.target.value} (${pliesText(Number(e.target.value))})`; };
  $('set-plies').onchange = (e) => { settings.plies = Number(e.target.value); changed(true); };
  $('set-diff').onchange = (e) => { settings.diff = e.target.value; changed(false); };
  const num = (id, key) => { $(id).onchange = (e) => { const v = Number(e.target.value); if (Number.isFinite(v)) settings[key] = v; changed(false); }; };
  num('set-rmin', 'rmin'); num('set-rmax', 'rmax'); num('set-bmin', 'bmin'); num('set-bmax', 'bmax');
  $('set-close').onchange = (e) => { settings.close = e.target.checked; changed(false); };
  $('set-side').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; settings.side = b.dataset.v; changed(true); };
  $('set-book').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; settings.bookMin = Number(b.dataset.v); changed(true); };
  $('set-themes').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const t = b.dataset.v, s = new Set(settings.themes);
    s.has(t) ? s.delete(t) : s.add(t);
    settings.themes = [...s]; changed(false);
  };
  $('set-board').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; settings.board = b.dataset.v; changed(false); };
  $('set-coords').onchange = (e) => { settings.coords = e.target.checked; changed(false); };
  $('set-moverows').onchange = (e) => { settings.moveRows = e.target.value; saveSettings(); applyBoardLook(); };
  $('set-lines').oninput = (e) => { $('set-lines-val').textContent = e.target.value; };
  $('set-lines').onchange = (e) => { settings.engineLines = Number(e.target.value); saveSettings(); document.dispatchEvent(new Event('vc:engine')); };
  $('set-keypad').onchange = (e) => { settings.keypad = e.target.checked; changed(false); };
  $('set-drag').onchange = (e) => { settings.dragMoves = e.target.checked; saveSettings(); applyInputPrefs(); };
  $('set-click').onchange = (e) => { settings.clickMoves = e.target.checked; saveSettings(); applyInputPrefs(); };
  $('set-offline').onchange = (e) => { settings.offline = net.offline = e.target.checked; saveSettings(); };
}

// ------------------------------------------------------------------ keypad --
function applyKeypad() {
  const k = $('keypad'), inp = $('move-in');
  k.hidden = !settings.keypad;
  inp.setAttribute('inputmode', settings.keypad ? 'none' : 'text');
  if (!settings.keypad || k.childElementCount) return;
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
    else if (v === 'go') submitMove(inp.value);
    else if (v === 'O-O' || v === 'O-O-O') inp.value = v;
    else inp.value += v;
  };
}

// ------------------------------------------------------------------- stats --
// one colour per ply count (index = plies); red is kept for failures elsewhere
const LINE_COLORS = ['#888', '#888', '#8a8a8a', '#7d8a2e', '#1aa3a3', '#a86ad8', '#3692e7', '#629924', '#d85000', '#d4a017', '#e05fa8',
  '#5b6ee1', '#2f9e6f', '#b5651d', '#7a4fc9', '#c9a227', '#1d8fb5', '#9e2f6b', '#4e8f2a', '#c95f3a', '#555'];
function renderStats() {
  const cur_h = settings.plies;
  let rows = '';
  for (let h = 2; h <= 20; h++) {
    const r = progress.ratings[h];
    if (!r && h !== cur_h) continue;
    const x = r || ratingFor(h);
    rows += `<tr class="${h === cur_h ? 'cur' : ''}"><td>${h} plies</td><td>${fmtRating(x)}</td><td>${x.n}</td><td>${x.n ? Math.round(100 * x.w / x.n) + '%' : '—'}</td><td>${x.best ?? '—'}</td></tr>`;
  }
  const views = Object.keys(OP_VIEWS);
  const opKeys = Object.keys(progress.ratings).filter((k) => k.startsWith('o:'))
    .sort((a, b) => { const [, va, na] = a.split(':'), [, vb, nb] = b.split(':'); return views.indexOf(va) - views.indexOf(vb) || (Number(na) || 99) - (Number(nb) || 99); });
  for (const k of opKeys) {
    const x = progress.ratings[k];
    rows += `<tr class="${k === trackKey() && trainMode === 'opening' ? 'cur' : ''}"><td>${trackLabel(k)}</td><td>${fmtRating(x)}</td><td>${x.n}</td><td>${x.n ? Math.round(100 * x.w / x.n) + '%' : '—'}</td><td>${x.best ?? '—'}</td></tr>`;
  }
  $('rtable').innerHTML = rows;
  drawChart();
  renderThemeStats();
  const recent = progress.attempts.slice(-15).reverse();
  $('recent').innerHTML = recent.length ? recent.map((a) => `<li><span class="${a.ok ? 'ok' : 'ko'}">${a.ok ? '✓' : '✗'} #${esc(a.id)}</span><span class="muted">${esc(trackLabel(a.h))} · ${a.pr}</span><span>${a.d == null ? 'unrated' : (a.d >= 0 ? '+' : '−') + Math.abs(a.d)}</span></li>`).join('')
    : '<li class="muted">No puzzles played yet.</li>';
}

// Themes that describe length, source or outcome rather than a tactic.
const GENERIC_THEMES = new Set(['short', 'long', 'veryLong', 'oneMove', 'master', 'masterVsMaster', 'superGM',
  'advantage', 'crushing', 'equality']);
function renderThemeStats() {
  const onlyCur = $('th-cur').checked, h = settings.plies;
  $('th-plies').textContent = h;
  const byId = new Map(PUZZLES.map((p) => [p.id, p]));
  const agg = new Map();
  for (const a of progress.attempts) {
    if (a.d == null || (onlyCur && a.h !== h)) continue;   // rated first attempts only
    const themes = a.th || byId.get(a.id)?.themes || [];
    for (const t of themes) {
      if (GENERIC_THEMES.has(t)) continue;
      const x = agg.get(t) || { n: 0, w: 0, sum: 0 };
      x.n++; x.w += a.ok ? 1 : 0; x.sum += a.pr; agg.set(t, x);
    }
  }
  const rows = [...agg].filter(([, x]) => x.n >= 3)
    .map(([t, x]) => ({ t, ...x, perf: Math.round(x.sum / x.n + 400 * (2 * x.w - x.n) / x.n) }))
    .sort((a, b) => a.perf - b.perf);
  $('th-body').innerHTML = rows.length ? rows.map((r) => `<tr><td>${esc(themeName(r.t))}</td><td>${r.n}</td><td>${Math.round(100 * r.w / r.n)}%</td><td>${r.perf}</td><td><button type="button" class="practice" data-t="${esc(r.t)}">Practice</button></td></tr>`).join('')
    : `<tr><td colspan="5" class="muted">Play a few more puzzles${onlyCur ? ` at ${h} plies` : ''} to see your strong and weak themes.</td></tr>`;
}

let chartRO;
function drawChart() {
  const svg = $('chart');
  // Tactics: one colour per number of hidden plies. Opening: the same colour per game length,
  // dashed by board view (old mixed-length tracks keep their own colours).
  const OP_COLORS = { 'o:board': '#c2185b', 'o:empty': '#00897b', 'o:none': '#8d6e63' };
  const OP_DASH = { board: '7 4', empty: '2 4', none: '10 3 2 3' };
  const colorOf = (k) => { const [, , n] = String(k).split(':'); return OP_COLORS[k] || LINE_COLORS[Number(n ?? k)] || '#888'; };
  const dashOf = (k) => { const [o, v, n] = String(k).split(':'); return o === 'o' && n ? OP_DASH[v] || '' : ''; };
  const series = Object.entries(progress.ratings).filter(([, r]) => r.hist && r.hist.length).map(([h, r]) => ({ h, pts: r.hist }));
  const draw = () => {
    const W = svg.clientWidth, H = svg.clientHeight;
    if (!W || !H) return;
    if (!series.length) {
      svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="currentColor" opacity=".6" font-size="14">Your rating history will appear here.</text>`;
      $('chart-legend').innerHTML = ''; return;
    }
    const all = series.flatMap((s) => s.pts);
    const t0 = Math.min(...all.map((p) => p[0])), t1 = Math.max(...all.map((p) => p[0]));
    let r0 = Math.min(...all.map((p) => p[1])), r1 = Math.max(...all.map((p) => p[1]));
    r0 = Math.floor((r0 - 50) / 100) * 100; r1 = Math.ceil((r1 + 50) / 100) * 100;
    const L = 44, R = 10, T = 10, B = 24;
    const X = (t) => L + (t1 === t0 ? (W - L - R) / 2 : (t - t0) / (t1 - t0) * (W - L - R));
    const Y = (r) => T + (r1 - r) / (r1 - r0) * (H - T - B);
    const step = (r1 - r0) > 800 ? 200 : 100;
    let g = '';
    for (let r = r0; r <= r1; r += step) g += `<line x1="${L}" x2="${W - R}" y1="${Y(r)}" y2="${Y(r)}" stroke="currentColor" opacity=".12"/><text x="${L - 6}" y="${Y(r) + 4}" text-anchor="end" font-size="11" fill="currentColor" opacity=".6">${r}</text>`;
    const fmtD = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    g += `<text x="${L}" y="${H - 6}" font-size="11" fill="currentColor" opacity=".6">${fmtD(t0)}</text>`;
    if (t1 > t0 && W > 360) g += `<text x="${W - R}" y="${H - 6}" text-anchor="end" font-size="11" fill="currentColor" opacity=".6">${fmtD(t1)}</text>`;
    for (const s of series) {
      const col = colorOf(s.h);
      const d = s.pts.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join('');
      g += `<path d="${d}" fill="none" stroke="${col}" stroke-width="${String(s.h) === String(trackKey()) ? 3 : 1.8}" stroke-linejoin="round"${dashOf(s.h) ? ` stroke-dasharray="${dashOf(s.h)}"` : ''}/>`;
      const last = s.pts[s.pts.length - 1];
      g += `<circle cx="${X(last[0])}" cy="${Y(last[1])}" r="3.5" fill="${col}"/>`;
    }
    svg.innerHTML = g;
    $('chart-legend').innerHTML = series.map((s) => `<span><i style="${dashOf(s.h) ? `border-top:3px dashed ${colorOf(s.h)};height:0` : `background:${colorOf(s.h)}`}"></i>${esc(trackLabel(s.h))}</span>`).join('');
  };
  if (!chartRO) { chartRO = new ResizeObserver(() => drawChart()); chartRO.observe(svg); }
  draw();
}

// ------------------------------------------------- backup & other devices --
// A backup file = progress + settings (progress-model.js makeBackup). Opening one shows what it
// would add, then merges (default) or replaces. The same merge runs for other open tabs and, later,
// for a sync server; only the way the backup travels would differ.
let PUZZLE_BY_ID = null, storageKept = null;
function puzzleRd(id) {
  if (!PUZZLE_BY_ID && PUZZLES.length) PUZZLE_BY_ID = new Map(PUZZLES.map((p) => [p.id, p]));
  return PUZZLE_BY_ID?.get(id)?.rd;
}
function setProgress(p, persist = true) {
  progress = p;
  seen = new Set(progress.attempts.map((a) => a.id));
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
  let t = `Your progress is stored only in this browser (${meta.device.label}): ${describe(counts(progress)) || 'nothing yet'}. Last backup: ${ago(st.last)}`;
  if (st.last && st.unsaved) t += `, ${plural(st.unsaved, 'new result')} since then`;
  t += '.';
  if (storageKept === false && st.unsaved + resultsTotal() > 0) t += " This browser may clear it if you don't use the app for a while, so keep a backup.";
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
      if (!(await shareFile(text, name))) { bkMsg('Not saved: the share sheet was closed.'); return; }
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
}

let pending = null;   // an opened backup waiting for Merge / Replace
function previewBackup(text) {
  let b;
  try { b = readBackup(text); } catch (e) { bkMsg(`Couldn't open it: ${e.message}.`, 'bad'); return; }
  const merged = mergeProgress(progress, b.progress, { puzzleRd });
  const replaced = deriveRatings(normaliseProgress(b.progress), { puzzleRd });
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
    Object.assign(settings, DEFAULTS, b.settings, { savedLines: lines });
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
  $('to-backup').onclick = (e) => { e.preventDefault(); showTab('settings'); $('backup').scrollIntoView({ block: 'start' }); };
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
function showTab(name) {
  currentTab = name;
  for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-selected', String(b.dataset.tab === name));
  const pane = name === 'opening' ? 'train' : name;
  for (const t of ['train', 'endgames', 'games', 'stats', 'settings']) $('pane-' + t).hidden = t !== pane;
  if (name === 'train' || name === 'opening') setTrainMode(name === 'opening' ? 'opening' : 'tactics');
  syncBoards();
  if (name === 'endgames') endgameUI.show(); else endgameUI.hide();
  if (name === 'games') { gamesUI?.show(); playUI.show(); } else { gamesUI?.hide(); playUI.hide(); }
  if (name !== 'endgames' && name !== 'games') cg.redrawAll();
  if (name === 'stats') renderStats();
  if (name === 'settings') { renderSettings(); renderBackup(); }
  if (name === 'stats') renderBackupNotice();
}

// -------------------------------------------------------------------- init --
function bind() {
  document.querySelector('.tabs').onclick = (e) => { const b = e.target.closest('button'); if (b) showTab(b.dataset.tab); };
  $('move-form').onsubmit = (e) => { e.preventDefault(); submitMove($('move-in').value); };
  $('btn-solution').onclick = showSolution;
  $('btn-next').onclick = nextPuzzle;
  $('moves').onclick = (e) => { const m = e.target.closest('.m.click'); if (m) showPly(Number(m.dataset.i)); };
  $('rv-first').onclick = () => showPly(0);
  $('rv-prev').onclick = () => pzAn.prev();
  $('rv-next').onclick = () => pzAn.next();
  $('rv-last').onclick = () => cur && showPly(cur.line.length);
  document.addEventListener('keydown', (e) => {
    if (!cur || $('pane-train').hidden) return;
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
  $('th-cur').onchange = renderThemeStats;
  $('th-body').onclick = (e) => {
    const b = e.target.closest('button.practice'); if (!b) return;
    settings.themes = [b.dataset.t]; saveSettings();
    showTab('train'); nextPuzzle();
  };
  bindSettings();
  bindData();
  openingsUI = initOpenings({ settings, save: saveSettings, changed: () => changed(true), basePool });
  endgameUI = initEndgames({ settings, save: saveSettings, get progress() { return progress; }, saveProgress, boardLook: lookFor });
  if (FEATURES.miniatures) gamesUI = initGames({ settings, save: saveSettings, get progress() { return progress; }, saveProgress, boardLook: lookFor, deviceId: meta.device.id });
  playUI = initPlay({ settings, save: saveSettings, get progress() { return progress; }, saveProgress, boardLook: lookFor });
  $('op-plies').oninput = (e) => showOpPlies(Number(e.target.value));
  $('op-plies').onchange = (e) => { settings.opPlies = Number(e.target.value); changed(true); };
  $('op-view-seg').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    settings.opView = b.dataset.v; saveSettings(); renderOpView();
    if (cur && cur.mode === 'opening' && !cur.rated && !cur.done) startPuzzle(cur.p);   // fresh puzzle: switch view now
    else { syncBoards(); renderRating(); }
  };
}
let openingsUI = null, endgameUI = null, gamesUI = null, playUI = null;

// Narrow layout (board above the panel, as on phones): the move box, result and buttons of the
// endgame trainer and of Maia games go right under the board instead of below the move list.
const stacked = window.matchMedia('(max-width: 899px)');
function placePlayControls() {
  for (const k of ['eg', 'pl']) {
    const el = $(`${k}-play`), to = $(`${k}-play-${stacked.matches ? 'under' : 'side'}`);
    if (el && to && el.parentElement !== to) {
      const focused = el.contains(document.activeElement) ? document.activeElement : null;
      to.append(el);
      focused?.focus({ preventScroll: true });
    }
  }
}
stacked.addEventListener?.('change', placePlayControls);
placePlayControls();

// Move lists stay as space-separated text (hs, ss, st) and are split only when a puzzle
// is played: with ~60k puzzles that halves memory use and load time on phones.
class Puzzle {
  get hidden() { return this._h || (this._h = this.hs.split(' ')); }
  get solution() { return this._s || (this._s = this.ss.split(' ')); }
  get start() { return this.st ? this.st.split(' ') : []; }
}
// puzzles.json comes in two shapes: version 1 (one object per puzzle, readable) and
// version 2 (compact rows with shared theme/opening tables, for the hosted app).
function decodePuzzles(data) {
  const make = (o) => Object.assign(new Puzzle(), o);
  if (data.version !== 2) {
    return data.puzzles.map(({ hidden, solution, start, bookMin, ...o }) => make({ ...o, hs: hidden.join(' '),
      hlen: hidden.length, ss: solution.join(' '), st: (start || []).join(' '), bm: bookMin ?? null }));
  }
  const { themes, openings, tags } = data;
  const themeLists = new Map();   // many puzzles share the same theme set
  return data.rows.map((r) => {
    const tk = r[9].join(',');
    let th = themeLists.get(tk);
    if (!th) { th = r[9].map((i) => themes[i]); themeLists.set(tk, th); }
    let hlen = r[2] ? 1 : 0; for (let i = 0; i < r[2].length; i++) if (r[2].charCodeAt(i) === 32) hlen++;   // 0 = opening-only puzzle
    return make({ id: r[0], fen: r[1], hs: r[2], hlen, ss: r[3],
      color: r[4] === 'w' ? 'white' : 'black', rating: r[5], rd: r[6], popularity: r[7], plays: r[8],
      themes: th, opening: openings[r[10]], eco: r[11], game: r[12], ply: r[13],
      speed: r[14], clock: r[15], date: r[16], blundererRating: r[17], solverRating: r[18],
      openingTags: r[19].length ? r[19].map((i) => tags[i]) : [], st: r[20] || '', oc: r[21], bm: r[22] ?? null });
  });
}

function registerOffline() {
  // Installable/offline only where service workers are allowed (not inside previews).
  try {
    if ('serviceWorker' in navigator && window.isSecureContext && window.top === window.self) {
      navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
    }
  } catch { /* not available here */ }
}

async function init() {
  registerOffline();
  renderFilterNote();
  bind();
  applyBoardLook();
  applyKeypad();
  renderRating();
  try {
    const res = await fetch(typeof __PUZZLE_FILE__ !== 'undefined' ? __PUZZLE_FILE__ : 'puzzles.json');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const reader = res.body.getReader(), chunks = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); got += value.length;
      $('status').textContent = `Loading puzzles… ${(got / 1e6).toFixed(1)} MB`;
    }
    const data = JSON.parse(await new Blob(chunks).text());
    PUZZLES = decodePuzzles(data);
  } catch (err) {
    $('status').textContent = `Couldn't load the puzzles (${err.message}).`;
    return;
  }
  upgradeStoredProgress();
  renderOpView();
  nextPuzzle();
}
// Results saved before format 2 get their ids (done by normaliseProgress) and the puzzle's RD,
// so ratings can be recalculated from the results alone; then the upgraded copy is saved.
function upgradeStoredProgress() {
  let changed = load(KEY_P, null)?.v !== progress.v && progress.attempts.length + progress.endgames.length > 0;
  for (const a of progress.attempts) if (a.prd == null) { a.prd = puzzleRd(a.id) || PUZZLE_RD; changed = true; }
  if (changed) save(KEY_P, progress);
  renderBackupNotice();
  keepStorage().then((ok) => { storageKept = ok; });
}
init();

// Read-only hook for automated tests.
window.__bt = { get cur() { return cur; }, get board() { return cg; }, get progress() { return progress; }, pool, get eg() { return endgameUI?.state; }, egStart: (p) => endgameUI?.start(p), get gm() { return gamesUI?.state; }, get pl() { return playUI?.state; }, maia };
