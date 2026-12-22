// Tactics → Blind storm and Blind streak (December 2026): Lichess's Puzzle Storm and Puzzle Streak,
// played blind. A puzzle starts on a normal board and the opponent's last move is played; you make
// your first move with the pieces in view, and from then on the pieces are hidden: the board shows
// only the last move, plus an arrow for the opponent's reply (Settings: the same switch as in Games).
// You have 3 lives in both modes (December 2026, his wish; Lichess's storm takes 10 s off, its streak
// ends at once): a wrong or impossible move costs one, shows the right move with the pieces back for a
// moment and goes on to the next puzzle; the third one ends the run.
//   Blind storm   3:00 from your first move, all puzzles with the same colour (as on Lichess)
//   Blind streak  no clock; one skip per run plays the move you're stuck on for you (as on Lichess).
//                 A streak survives a reload (as on Lichess); a storm stops when you leave it.
// Difficulty: Lichess's own curves, exactly (see CURVES). Puzzles: their own pool since December 2026
// (pool br of src/puzzlestore.js; tools/blind_pick.py on the mac-scripts branch): Lichess puzzles with
// 90+ popularity, 300+ plays and a deviation of 90 or less, at least two moves of yours (in a one-move
// puzzle the pieces would never be hidden), none of them in Visualisation tactics, Opening or Blind
// tactics, and a longest puzzle per rating step: 2 moves at the start, then 3, 4 from 1270 and 5 from
// 2100. Fresh ones first: not in your last few thousand storm and streak puzzles.
// Finished runs go to progress.pzruns (progress-model.js); the best score is the high score (Stats).
import { Chess } from 'chess.js';
import { makeBoard } from './board.js';
import { blindInput } from './blindinput.js';
import { createAnalysis } from './analysis.js';
import { interpret, sameMove, normalise, resolveMove, isPromotion } from './notation.js';
import { newId, runStats } from './progress-model.js';
import { $, esc, ratingsOff } from './util.js';
import { played } from './counter.js';

// ----------------------------------------------------------------- curves ---
// Lichess (lila, December 2026): modules/storm/src/main/StormSelector.scala and
// modules/puzzle/src/main/PuzzleStreak.scala. Each step is [target rating, number of puzzles]; the
// puzzles of a step come from Lichess's rating "path" around the target (boundaries in PATHS; a target
// on a boundary takes both paths), and the whole run is sorted easiest first.
const PATHS = [800, 900, 1000, 1100, 1200, 1270, 1340, 1410, 1480, 1550, 1620, 1690, 1760, 1830, 1900, 2000, 2100,
  2200, 2350, 2500, 2650, 2800];
export const CURVES = {
  storm: [[1050, 7], [1150, 7], [1300, 8], [1450, 9], [1600, 10], [1750, 11], [1900, 13], [2050, 15], [2199, 17],
    [2349, 19], [2499, 21]],                                  // 137 puzzles
  streak: [[1050, 3], [1150, 4], [1300, 5], [1450, 6], [1600, 7], [1750, 8], [1900, 10], [2050, 13], [2199, 15],
    [2349, 17], [2499, 19], [2649, 21], [2799, 21]],          // 149 puzzles
};
export const STORM_MS = 3 * 60e3;
export const RUN_NAMES = { storm: 'Blind storm', streak: 'Blind streak' };
/** The ratings a step takes its puzzles from: [lowest, highest]. */
export function band(target) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i + 1 < PATHS.length; i++) {
    if (PATHS[i] <= target && target <= PATHS[i + 1]) { lo = Math.min(lo, PATHS[i]); hi = Math.max(hi, PATHS[i + 1]); }
  }
  return [lo, hi];
}
const plies = (s) => { let n = s ? 1 : 0; for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 32) n++; return n; };
/** Can a puzzle be in a run? At least two moves of yours (three plies of solution). */
export const eligible = (p) => plies(p.ss) >= 3 && (p.hlen > 0 || !!p.st);
/**
 * The puzzles of one run, easiest first. pool: eligible puzzles; color: only puzzles where you play
 * that colour (storm); fresh(p): prefer these, the others only when a step has too few; weight(p):
 * how likely a puzzle is drawn (puzzles of rare themes while their pool is partly loaded, see
 * src/puzzlestore.js). out.low: a step had fewer than twice its puzzles fresh (time for more puzzles);
 * out.short: the rating of the first step with fewer fresh puzzles than it takes (repeats), else null.
 */
export function pickRun(pool, mode, { color = null, fresh = () => true, random = Math.random, weight = null } = {}) {
  const used = new Set(), out = [];
  let low = false, short = null;
  // weighted: each puzzle drawn with probability ∝ its weight (sort by random^(1/weight), largest first)
  const shuffle = weight ? (a) => a.map((p) => [random() ** (1 / weight(p)), p]).sort((x, y) => y[0] - x[0]).map((x) => x[1])
    : (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  for (const [target, n] of CURVES[mode]) {
    const [lo, hi] = band(target);
    const all = pool.filter((p) => p.rating >= lo && p.rating <= hi && (!color || p.color === color) && !used.has(p.id));
    const a = all.filter(fresh), b = a.length < n ? all.filter((p) => !fresh(p)) : [];
    if (a.length < 2 * n) low = true;
    if (a.length < n && short == null) short = target;
    for (const p of [...shuffle(a), ...shuffle(b)].slice(0, n)) { used.add(p.id); out.push(p); }
  }
  out.sort((x, y) => x.rating - y.rating);
  out.low = low;
  out.short = short;
  return out;
}

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const KEY_STREAK = 'bt.v1.streak';     // the streak on, so it survives a reload
const KEY_RECENT = 'bt.v1.runseen';    // ids of the last storm/streak puzzles (this device only)
const RECENT_MAX = 3000;
// Timings, like Lichess: storm plays the opponent's moves at once (they still slide, 200 ms, and you can
// move while they do); streak waits a moment before the opponent's last move so you see it happen.
const OPP_MS = { storm: 0, streak: 250 };     // the opponent's last move, before yours
const REPLY_MS = { storm: 0, streak: 0 };     // the opponent's reply to your move
const SOLVED_MS = 450;                        // streak: the solved position, pieces shown, before the next
const LIVES = 3;                              // mistakes a run allows: the last one ends it
const MISSED_MS = 1000;   // storm, a mistake: the right move shown, before the next puzzle (streak waits for Next puzzle)
const fmtTime = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const lifeText = (n) => `${n} ${n === 1 ? 'life' : 'lives'}`;
const DESC = {
  storm: 'Solve as many puzzles as you can in 3 minutes; the clock starts with your first move. After your first move in each puzzle the pieces disappear. You have 3 lives: a wrong move costs one and the third ends the run.',
  streak: 'Puzzles get harder as you go, with no clock. After your first move in each puzzle the pieces disappear. You have 3 lives: a wrong move costs one and the third ends the streak. You can skip one move per run.',
};

export function initRuns(ctx) {
  // ctx: { settings, save(), progress (getter), saveProgress(), boardLook(el), puzzles(): all puzzles loaded,
  //        weight(p) and more(): see pickRun, short(mode, rating): a step had fewer fresh puzzles than it takes,
  //        seen(): Set of puzzle ids played in Tactics and Opening }
  const S = ctx.settings;
  const boardEl = $('rn-board');
  const cg = makeBoard(boardEl, {
    coordinates: true, disableContextMenu: true,
    animation: { enabled: true, duration: 200 },
    highlight: { lastMove: true, check: true },
    movable: { free: false, color: undefined },
    drawable: { enabled: false, visible: true },
  });
  cg.set({ viewOnly: true });
  ctx.boardLook(boardEl);
  const an = createAnalysis({ cg, box: $('rn-an'), settings: S, save: ctx.save, nav: true, keys: true });
  const bi = blindInput(cg, boardEl, { active: () => canMove(), color: () => R.P.p.color,
    promotes: (from, to) => isPromotion(R.P.ch, from, to), onMove: boardMove });

  let mode = 'storm', shown = false, clockT = 0;
  const runs = { storm: null, streak: null };   // the run of each mode, kept while you look elsewhere
  let R = null;                                 // runs[mode]
  // R: { mode, list, i, score, hi, skip, lives, color, started, end, results: [{ id, r, ok, k?, label?, right? }], over, P }
  //    (a missed puzzle keeps the step you went wrong on, k, what you played and the right move)
  // R.P, the puzzle on: { p, ch, preFen, startFen, line: [{ san, from, to, color, kind }], step,
  //                       hidden, ready, done, busy }

  // ------------------------------------------------------------- puzzles --
  let pool = null, poolOf = null, byId = null;
  function getPool() {
    const all = ctx.puzzles();
    if (poolOf !== all || pool.length === 0) { pool = all.filter(eligible); byId = new Map(pool.map((p) => [p.id, p])); poolOf = all; }
    return pool;
  }
  let recent = null;
  function recentIds() {
    if (!recent) {
      try { const a = JSON.parse(localStorage.getItem(KEY_RECENT) || '[]'); recent = Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []; }
      catch { recent = []; }
    }
    return recent;
  }
  function remember(id) {
    const a = recentIds();
    a.push(id);
    if (a.length > RECENT_MAX) a.splice(0, a.length - RECENT_MAX);
    try { localStorage.setItem(KEY_RECENT, JSON.stringify(a)); } catch { /* storage full or off */ }
  }
  /** The position before the opponent's last move, that move, and where its game stood. */
  function setup(p) {
    const seq = p.hlen ? p.hidden : p.start;
    const ch = new Chess(p.hlen ? p.fen : START);
    for (let i = 0; i < seq.length - 1; i++) ch.move(seq[i]);
    return { ch, last: seq[seq.length - 1] };
  }

  // ---------------------------------------------------------------- runs --
  function newRun() {
    const P = getPool();
    if (!P.length) { R = runs[mode] = null; render(); return; }
    const seen = ctx.seen(), rec = new Set(recentIds());
    const color = mode === 'storm' ? (Math.random() < 0.5 ? 'white' : 'black') : null;
    const list = pickRun(P, mode, { color, fresh: (p) => !seen.has(p.id) && !rec.has(p.id), weight: ctx.weight });
    if (list.low) ctx.more?.();   // running low on fresh puzzles: the next part of a pool, for later runs
    if (list.short != null) ctx.short?.(mode, list.short);   // out of fresh ones at a step: see main.js
    R = runs[mode] = { mode, list, i: 0, score: 0, hi: 0, skip: mode === 'streak' ? 1 : 0, lives: LIVES, color, started: false, end: 0,
      results: [], over: null, P: null, t0: Date.now() };
    startPuzzle();
  }
  // a streak from before a reload (only while the puzzle file still has all its puzzles)
  function restoreStreak() {
    let s;
    try { s = JSON.parse(localStorage.getItem(KEY_STREAK) || 'null'); } catch { s = null; }
    if (!s || !Array.isArray(s.ids) || !Number.isInteger(s.i)) return false;
    getPool();
    const list = s.ids.map((id) => byId.get(id));
    if (!list.length || list.some((p) => !p) || s.i >= list.length) { forgetStreak(); return false; }
    R = runs.streak = { mode: 'streak', list, i: s.i, score: Number(s.score) || 0, hi: Number(s.hi) || 0, skip: s.skip ? 1 : 0,
      lives: Number.isInteger(s.lives) && s.lives > 0 ? Math.min(s.lives, LIVES) : LIVES, color: null, started: true, end: 0, results: Array.isArray(s.results) ? s.results : [], over: null, P: null, t0: Number(s.t0) || Date.now() };
    startPuzzle();
    return true;
  }
  function keepStreak() {
    if (!R || R.mode !== 'streak' || R.over) return;
    try {
      localStorage.setItem(KEY_STREAK, JSON.stringify({ ids: R.list.map((p) => p.id), i: R.i, score: R.score, hi: R.hi,
        skip: R.skip, lives: R.lives, results: R.results, t0: R.t0 }));
    } catch { /* storage full or off */ }
  }
  function forgetStreak() { try { localStorage.removeItem(KEY_STREAK); } catch { /* storage off */ } }

  function startPuzzle() {
    const run = R, p = run.list[run.i];
    const { ch, last } = setup(p);
    const P = run.P = { p, ch, preFen: ch.fen(), startFen: null, line: [], step: 0, hidden: false, ready: false, done: false, busy: false };
    an.close(); bi.cancel();
    $('rn-move').value = '';
    fb('');
    drawBoard(false);
    if (run.mode === 'streak') keepStreak();
    render();
    const go = () => {
      if (R !== run || run.P !== P || run.over) return;
      const m = ch.move(last);
      P.startFen = ch.fen();
      P.line.push({ san: m.san, from: m.from, to: m.to, color: m.color, kind: 'setup' });
      P.ready = true;
      drawBoard();
      renderMoves();
      if (shown && !S.keypad) $('rn-move').focus({ preventScroll: true });
    };
    if (OPP_MS[run.mode]) setTimeout(go, OPP_MS[run.mode]); else go();
  }
  const canMove = () => !!(R && !R.over && R.P && R.P.ready && !R.P.done && !R.P.busy && !an.active);

  function drawBoard(animate = true) {
    const P = R.P, last = P.line[P.line.length - 1];
    const blind = P.hidden && !P.done;
    boardEl.classList.toggle('blind', blind);
    cg.set({ fen: P.ch.fen(), orientation: R.color || P.p.color, turnColor: P.ch.turn() === 'w' ? 'white' : 'black',
      lastMove: last ? [last.from, last.to] : undefined, check: false, animation: { enabled: animate } });
    cg.set({ animation: { enabled: true } });
    // the opponent's reply as a quiet arrow while the pieces are hidden (the setting from Games)
    cg.setAutoShapes(blind && S.oppArrow !== false && last && last.color !== P.p.color[0]
      ? [{ orig: last.from, dest: last.to, brush: 'paleBlue' }] : []);
  }

  // ------------------------------------------------------------- moves --
  function submit(text) {
    if (!R || R.over) return;
    if (R.waiting) { next(); return; }
    if (!text.trim() || !canMove()) return;
    const { syntax, cands, needPiece } = interpret(R.P.ch, text);
    if (!syntax) { fb('Use notation like Nxe5, exd5, O-O, e8=Q'); $('rn-move').select(); return; }
    if (needPiece) { fb(`Which piece? Add it: ${needPiece}=Q, =N, =R or =B.`); $('rn-move').select(); return; }
    $('rn-move').value = '';
    judge(cands, normalise(text));
  }
  // a move on the board (dragged or two clicks): an impossible one is a mistake too
  function boardMove(mv) {
    if (!canMove()) return;
    const m = resolveMove(R.P.ch, mv);
    judge(m ? [m] : [], `${mv.from}–${mv.to}${mv.promotion ? '=' + mv.promotion.toUpperCase() : ''}`);
  }
  function judge(cands, label) {
    const P = R.P, sol = P.p.solution;
    const expected = new Chess(P.ch.fen()).move(sol[P.step]);
    let played = cands.find((m) => sameMove(m, expected));
    // like Lichess: any mate on the last move counts
    if (!played && P.step === sol.length - 1) played = cands.find((m) => { const t = new Chess(P.ch.fen()); t.move(m); return t.isCheckmate(); });
    if (!played) { fail(label, expected.san); return; }
    mine(played, 'mine');
  }
  // your move (or the skipped one, played for you), then the opponent's reply
  function mine(mv, kind) {
    const run = R, P = run.P;
    const m = P.ch.move(mv);
    P.line.push({ san: m.san, from: m.from, to: m.to, color: m.color, kind });
    P.step++;
    P.hidden = true;                                   // from your first move on, no pieces
    if (!run.started) { run.started = true; if (run.mode === 'storm') startClock(); }
    if (P.step >= P.p.solution.length || P.ch.isCheckmate()) { solved(); return; }
    fb('✓ Keep going…', 'good');
    const reply = () => {
      if (R !== run || run.P !== P || run.over) return;
      const r = P.ch.move(P.p.solution[P.step]);
      P.line.push({ san: r.san, from: r.from, to: r.to, color: r.color, kind: 'reply' });
      P.step++;
      P.busy = false;
      drawBoard();
      renderMoves();
      render();
    };
    if (!REPLY_MS[run.mode]) { reply(); return; }      // at once: your move and the reply in one go
    P.busy = true;
    drawBoard();
    renderMoves();
    render();
    setTimeout(reply, REPLY_MS[run.mode]);
  }
  function skip() {
    if (!R || R.mode !== 'streak' || R.skip < 1 || !canMove()) return;
    R.skip = 0;
    const P = R.P;
    mine(new Chess(P.ch.fen()).move(P.p.solution[P.step]), 'shown');
    keepStreak();
  }
  function solved() {
    const run = R, P = run.P;
    P.done = true;
    run.score++;
    run.hi = Math.max(run.hi, P.p.rating);
    run.results.push({ id: P.p.id, r: P.p.rating, ok: true });
    played(run.mode, P.p.rating, true);
    remember(P.p.id);
    run.i++;
    fb('✓ Solved!', 'good');
    renderMoves();
    if (run.i >= run.list.length) { drawBoard(); end('all'); return; }
    if (run.mode === 'storm') { startPuzzle(); return; }
    // streak: the solved position with its pieces for a moment, then the next puzzle
    keepStreak();
    drawBoard();
    render();
    setTimeout(() => { if (R === run && run.P === P && !run.over) startPuzzle(); }, SOLVED_MS);
  }
  function fail(label, right) {
    const run = R, P = run.P;
    P.done = true;
    run.lives--;
    if (!run.started) { run.started = true; if (run.mode === 'storm') startClock(); }   // a wrong first move starts the run too
    run.results.push({ id: P.p.id, r: P.p.rating, ok: false, k: P.step, label, right });
    played(run.mode, P.p.rating, false);
    remember(P.p.id);
    if (run.lives < 1) { end('mistake', { label, right }); return; }
    // a life gone: the position with its pieces and the right move as a green arrow, then the next
    // puzzle: in storm after a second, in streak when you're ready (Next puzzle, or Enter)
    run.i++;
    if (run.mode === 'streak') keepStreak();
    bi.cancel();
    drawBoard();
    const m = new Chess(P.ch.fen()).move(P.p.solution[P.step]);
    cg.setAutoShapes([{ orig: m.from, dest: m.to, brush: 'green' }]);
    fb(`✗ ${label} wasn't the move: ${right} was. ${lifeText(run.lives)} left.`, 'bad');
    if (run.mode === 'streak') {
      run.waiting = true;
      render();
      if (!S.keypad) $('rn-next').focus({ preventScroll: true });
      return;
    }
    render();
    setTimeout(() => {
      if (R !== run || run.P !== P || run.over) return;
      if (run.i >= run.list.length) end('all'); else startPuzzle();
    }, MISSED_MS);
  }
  function next() {
    if (!R || R.over || !R.waiting) return;
    R.waiting = false;
    if (R.i >= R.list.length) end('all'); else startPuzzle();
  }

  // ------------------------------------------------------------- clock --
  function startClock() {
    R.end = Date.now() + STORM_MS;
    clearInterval(clockT);
    clockT = setInterval(tick, 100);
    tick();
  }
  function tick() {
    if (!R || R.mode !== 'storm' || !R.started || R.over) { clearInterval(clockT); return; }
    const left = R.end - Date.now();
    renderClock(left);
    if (left <= 0) end('time');
  }
  function renderClock(left) {
    $('rn-time').textContent = fmtTime(left);
    $('rn-time').classList.toggle('low', left < 10e3);
    $('rn-bar').firstElementChild.style.width = `${Math.max(0, Math.min(100, (100 * left) / STORM_MS))}%`;
  }

  // --------------------------------------------------------------- end --
  // why: 'mistake' | 'time' (storm) | 'all' (every puzzle solved) | 'stop'. A stopped storm doesn't
  // count (like the drills' 1:00 runs); ending a streak keeps its score.
  function end(why, x = {}) {
    const run = R;
    if (!run || run.over) return;
    clearInterval(clockT);
    bi.cancel();
    const counted = why !== 'stop' || run.mode === 'streak';
    const before = runStats(ctx.progress, run.mode);
    run.over = { why, ...x, counted, before };
    if (run.mode === 'storm') renderClock(why === 'time' ? 0 : run.end - Date.now());
    if (counted && (run.score > 0 || why !== 'stop')) {
      const p = ctx.progress;
      (p.pzruns ||= []).push({ u: newId(), t: Date.now(), m: run.mode, s: run.score, end: why, x: LIVES - run.lives, ...(run.hi ? { hi: run.hi } : {}) });
      ctx.saveProgress();
    }
    if (run.mode === 'streak') forgetStreak();
    // the puzzle you were on, with its pieces, where you went wrong: step on with ▶ for the solution
    const P = run.P;
    run.shown = null;
    if (P && P.startFen && why !== 'all') {
      P.done = true;
      review(P.p, P.step, why === 'mistake');
      if (why === 'mistake') run.shown = run.results.length - 1;
    } else if (P) { P.done = true; boardEl.classList.remove('blind'); }
    render();
    $('rn-again').focus({ preventScroll: true });
  }
  // a puzzle of the run on the analysis board, k moves of yours and the opponent's in, with the right
  // move as a green arrow if you went wrong there (after the analysis board has drawn itself)
  function review(p, k, arrow) {
    const run = R, { ch, last } = setup(p);
    ch.move(last);
    boardEl.classList.remove('blind');
    an.open({ startFen: ch.fen(), sans: p.solution, k, orientation: run.color || p.color });
    if (!arrow) return;
    for (let j = 0; j < k; j++) ch.move(p.solution[j]);
    const m = ch.move(p.solution[k]);
    requestAnimationFrame(() => { if (R === run && an.active && an.view?.k === k && !an.view.inLine) cg.setAutoShapes([{ orig: m.from, dest: m.to, brush: 'green' }]); });
  }
  // the result list: a missed puzzle (✗) opens here on the board; ✓ ones (and a ✗ with Ctrl/⌘) go to Lichess
  function pickResult(e) {
    const a = e.target.closest('a.bad[data-i]');
    if (!a || !R?.over || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const i = Number(a.dataset.i), x = R.results[i];
    getPool();
    const p = x && byId.get(x.id);
    if (!p || !Number.isInteger(x.k)) return;   // a puzzle no longer loaded, or from an old saved streak: Lichess
    e.preventDefault();
    R.shown = i;
    review(p, x.k, true);
    renderResult();
  }
  function abort() {   // a storm you leave: gone, not counted
    clearInterval(clockT);
    if (R && R.mode === 'storm') { R.over = { why: 'gone' }; runs.storm = null; R = null; }
  }

  // ------------------------------------------------------------ render --
  function fb(text, cls = '') { const f = $('rn-fb'); f.textContent = text; f.className = `feedback ${cls}`.trim(); }
  function renderMoves() {
    const el = $('rn-moves'), P = R?.P;
    if (!P || !P.line.length) { el.innerHTML = ''; return; }
    const [, turn, , , , full] = P.preFen.split(' ');
    let num = Number(full) || 1, html = '', i = 0;
    const line = P.line, cell = (m) => `<span class="m ${m.kind}">${esc(m.san)}</span>`;
    if (turn === 'b') { html += `<li><span class="n">${num}.</span><span class="m muted">…</span>${cell(line[0])}</li>`; i = 1; num++; }
    for (; i < line.length; i += 2, num++) html += `<li><span class="n">${num}.</span>${cell(line[i])}${line[i + 1] ? cell(line[i + 1]) : '<span></span>'}</li>`;
    el.innerHTML = html;
  }
  function renderHigh() {
    const st = runStats(ctx.progress, mode);
    $('rn-hs').textContent = st ? `High score ${st.best}` : 'No high score yet';
  }
  function render() {
    $('rn-name').textContent = RUN_NAMES[mode];
    renderHigh();
    const over = !!R?.over;
    $('rn-play').hidden = over;
    $('rn-result').hidden = !over;
    if (!R) {
      $('rn-score').textContent = '0';
      $('rn-lives').innerHTML = '';
      $('rn-moves').innerHTML = '';
      fb(getPool().length ? '' : 'Loading puzzles…');
      return;
    }
    if (over) { renderResult(); return; }
    const P = R.P, storm = R.mode === 'storm';
    $('rn-score').textContent = R.score;
    $('rn-lives').innerHTML = Array.from({ length: LIVES }, (_, j) => `<svg viewBox="0 0 312 272" class="${j < R.lives ? '' : 'lost'}" aria-hidden="true"><use href="#knight"/></svg>`).join('');
    $('rn-livesbox').title = `${lifeText(R.lives)} left: a wrong move costs one`;
    $('rn-clockbox').hidden = !storm;
    $('rn-bar').hidden = !storm;
    if (storm && !R.started) renderClock(STORM_MS);
    $('rn-desc').textContent = DESC[R.mode];
    $('rn-desc').hidden = R.started;
    const name = P.p.color === 'white' ? 'White' : 'Black';
    $('rn-move').placeholder = `${name} to move, e.g. Nxe5`;
    $('rn-next').hidden = !R.waiting;
    $('rn-skip').hidden = storm || !!R.waiting;
    $('rn-skip').disabled = R.skip < 1;
    $('rn-skip').textContent = R.skip < 1 ? 'Skip used' : 'Skip this move';
    $('rn-skip').title = 'Plays the right move for you, so the streak goes on. Once per run.';
    $('rn-stop').hidden = !R.started;
    $('rn-stop').textContent = storm ? 'Stop' : 'End streak';
    $('rn-stop').title = ratingsOff() ? (storm ? 'Stop this run' : 'End the streak here')
      : storm ? 'Stop this run (it won\'t count for the high score)' : 'End the streak here (your score counts)';
  }
  function renderResult() {
    const o = R.over, storm = R.mode === 'storm';
    $('rn-res-title').textContent = { mistake: storm ? 'Run over' : 'Streak over', time: 'Time\'s up', all: R.lives < LIVES ? 'All puzzles played!' : 'All puzzles solved!', stop: storm ? 'Stopped' : 'Streak ended' }[o.why] || 'Run over';
    $('rn-res-score').textContent = R.score;
    const off = ratingsOff();   // Settings: no ratings or high scores (the high score note is .rt)
    $('rn-res-sub').textContent = `${R.score === 1 ? 'puzzle' : 'puzzles'} solved${R.hi && !off ? ` · hardest ${R.hi}` : ''}`;
    const x = R.results[R.shown], missed = R.results.filter((y) => !y.ok && Number.isInteger(y.k)).length;
    $('rn-res-why').innerHTML = (x && !x.ok
      ? `<span class="bad">✗ ${esc(x.label)}</span> wasn't the move: <b>${esc(x.right)}</b> was (green arrow). Step through the puzzle with ▶ under the board.`
      : R.shown == null && o.why !== 'all' && R.P?.startFen ? 'The puzzle you were on is under the board: step through it with ▶.' : '')
      + (missed > (x && !x.ok ? 1 : 0) ? ` <span class="muted">Click a red ✗ below to see ${x && !x.ok ? 'another' : 'a'} puzzle you missed.</span>` : '');
    const st = o.before;
    let note, good = false;
    if (!o.counted) note = 'Stopped early: not counted for the high score.';
    else if (!R.score) note = st?.best ? `High score: ${st.best}` : '';
    else if (!st || R.score > st.best) { note = st?.best ? `New high score! (was ${st.best})` : 'Your first high score!'; good = true; }
    else note = `High score: ${st.best}`;
    $('rn-res-note').textContent = note;
    $('rn-res-note').className = `feedback${good ? ' good' : ''}`;
    $('rn-list').innerHTML = R.results.map((x, i) => `<a class="${x.ok ? 'ok' : 'bad'}${i === R.shown ? ' on' : ''}"${x.ok ? '' : ` data-i="${i}"`} href="https://lichess.org/training/${encodeURIComponent(x.id)}" target="_blank" rel="noopener noreferrer" title="${x.ok ? '' : 'Show it on the board here (Ctrl/⌘-click: '}Puzzle #${esc(x.id)} on Lichess${x.ok ? '' : ')'}">${x.ok ? '✓' : '✗'} ${off ? i + 1 : x.r}</a>`).join('');
    $('rn-list').hidden = !R.results.length;
  }

  // ------------------------------------------------------------ binding --
  $('rn-form').onsubmit = (e) => { e.preventDefault(); submit($('rn-move').value); };
  $('rn-skip').onclick = skip;
  $('rn-next').onclick = next;
  $('rn-list').addEventListener('click', pickResult);
  $('rn-stop').onclick = () => { if (R && !R.over && R.started) end('stop'); };
  $('rn-again').onclick = () => { newRun(); render(); };
  document.addEventListener('vc:ratings', () => { if (shown) render(); });   // Settings → hide ratings
  document.addEventListener('keydown', (e) => {
    if (!shown || !R || e.metaKey || e.ctrlKey || e.altKey) return;
    if (document.querySelector('.more-menu:not([hidden])')) return;
    const inField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName);
    if (R.over) return;
    if (R.waiting && e.key === 'Enter' && !inField && e.target.tagName !== 'BUTTON') { e.preventDefault(); next(); return; }
    // typing a move anywhere goes to the move box; Escape clears it
    if (!inField && /^[a-hKQRBNOo0-8xX=]$/.test(e.key)) { $('rn-move').focus(); return; }
    if (e.key === 'Escape' && e.target.id === 'rn-move') e.target.value = '';
  });

  return {
    /** Show Blind storm or Blind streak (from the Tactics menu). */
    show(m) {
      if (m !== mode) { if (mode === 'storm' && R && R.started && !R.over) abort(); mode = m; }
      shown = true;
      R = runs[mode];
      if (!R && getPool().length) { if (mode !== 'streak' || !restoreStreak()) newRun(); }
      render();
      cg.redrawAll();
      if (R?.started && R.mode === 'storm' && !R.over) tick();
    },
    hide() {
      if (!shown) return;
      shown = false;
      if (R && R.mode === 'storm' && R.started && !R.over) abort();
    },
    /** The puzzles have loaded: start a run if one is waiting for them. */
    ready() { if (shown) this.show(mode); },
    /** While the puzzles load (or if they couldn't): what to say instead of a run. */
    loading(text) { if (shown && !R) fb(text); },
    hasBoard: () => true,
    get board() { return cg; },
    get state() {
      if (!R) return { mode, run: null };
      const P = R.P;
      return { mode, score: R.score, i: R.i, n: R.list.length, ratings: R.list.map((p) => p.rating), colors: [...new Set(R.list.map((p) => p.color))],
        started: R.started, over: R.over && { why: R.over.why, counted: R.over.counted }, skip: R.skip, lives: R.lives, waiting: !!R.waiting, end: R.end,
        puzzle: P && { id: P.p.id, color: P.p.color, solution: P.p.solution, step: P.step, ready: P.ready, hidden: P.hidden, done: P.done, busy: P.busy, fen: P.ch.fen() },
        blind: boardEl.classList.contains('blind') };
    },
    /** Stats: best, best of the last 7 days, average of the last 10 and number of runs, per mode. */
    renderStats(tbody) {
      tbody.innerHTML = ['streak', 'storm'].map((k) => {
        const st = runStats(ctx.progress, k);
        return `<tr><td>${RUN_NAMES[k]}</td><td>${st ? st.best : '—'}</td><td>${st?.week ?? '—'}</td>`
          + `<td>${st ? st.avg.toFixed(1).replace(/\.0$/, '') : '—'}</td><td>${st ? st.n : 0}</td></tr>`;
      }).join('');
    },
    /** For tests: a fresh run now. */
    restart() { if (R && !R.over) clearInterval(clockT); runs[mode] = null; R = null; newRun(); render(); },
  };
}
