// More → drills (December 2026): short exercises for the board in your head.
//   Coordinates    find a named square on a board without coordinates, or name the square that
//                  lights up (like Lichess's coordinate trainer)
//   Square colours light or dark? (no board)
//   Diagonals      both diagonals through a square, end to end (no board)
//   Bishop moves   the square(s) a bishop passes through between two squares, or Impossible!
//   Knight moves   every square a knight can jump to, or a knight's journey between two squares
// Each drill has its few options on its start screen. A 1:00 run that runs to the end is saved
// (progress.drills, synced and backed up like other results); the best one is the drill's high
// score (Stats → Drills). ∞ runs are practice and are not saved.
// Squares are typed (a letter, then a number: no Enter needed) or tapped on the letter and number
// buttons; there is no text box, so phones never open their own keyboard.
import { makeBoard } from './board.js';
import { newId, drillStats } from './progress-model.js';
import { $, esc } from './util.js';
import { played } from './counter.js';


// ---------------------------------------------------------------- squares ---
const FILES = 'abcdefgh';
export const sq = (f, r) => FILES[f] + (r + 1);
export const fr = (s) => [FILES.indexOf(s[0]), Number(s[1]) - 1];
const onBoard = (f, r) => f >= 0 && f < 8 && r >= 0 && r < 8;
const ALL = Array.from({ length: 64 }, (_, i) => sq(i % 8, i >> 3));
const CORNERS = new Set(['a1', 'h1', 'a8', 'h8']);
const onEdge = (s) => 'ah'.includes(s[0]) || '18'.includes(s[1]);
// Diagonals: the first 5 squares of a run are never on the edge of the board, later ones 1 time in 20
// (an edge square is an end of its own diagonals, which makes it a different, odd question); corners never
const DIAG_INNER = ALL.filter((s) => !onEdge(s)), DIAG_EDGE = ALL.filter((s) => onEdge(s) && !CORNERS.has(s));
const DIAG_FIRST_INNER = 5, DIAG_EDGE_ODDS = 0.05;
export const isLight = (s) => { const [f, r] = fr(s); return (f + r) % 2 === 1; };   // a1 is dark
const rnd = (n) => Math.floor(Math.random() * n);
const pick = (a) => a[rnd(a.length)];
const other = (s, from = ALL) => { let x; do x = pick(from); while (x === s); return x; };

/** Both diagonals through s, each as its two end squares: [[a1–h8 direction], [a8–h1 direction]]. */
export function diagonals(s) {
  const [f, r] = fr(s);
  const end = (df, dr) => { let x = f, y = r; while (onBoard(x + df, y + dr)) { x += df; y += dr; } return sq(x, y); };
  return [[end(-1, -1), end(1, 1)], [end(-1, 1), end(1, -1)]];
}
const sameDiagonal = (a, b) => { const [f1, r1] = fr(a), [f2, r2] = fr(b); return f1 - r1 === f2 - r2 || f1 + r1 === f2 + r2; };
/** The squares a bishop can pass through from a to b in two moves (a, b of one colour, not on one diagonal). */
export function bishopVia(a, b) {
  const [f1, r1] = fr(a), [f2, r2] = fr(b), out = [];
  for (const [p, q] of [[f1 - r1, f2 + r2], [f2 - r2, f1 + r1]]) {   // the square with x − y = p and x + y = q
    const x = (p + q) / 2, y = (q - p) / 2;
    if (Number.isInteger(x) && onBoard(x, y)) out.push(sq(x, y));
  }
  return [...new Set(out)];
}
const KN = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
export function knightMoves(s) {
  const [f, r] = fr(s);
  return KN.map(([a, b]) => [f + a, r + b]).filter(([x, y]) => onBoard(x, y)).map(([x, y]) => sq(x, y));
}
/** Points for a knight's journey done in n jumps where the shortest takes best: best, less a point
 *  for every extra jump, at least 1. */
export const journeyPoints = (n, best) => Math.max(1, best - (n - best));
/** Fewest knight jumps from a to b. */
export function knightDist(a, b) {
  const d = new Map([[a, 0]]), todo = [a];
  while (todo.length) {
    const s = todo.shift();
    if (s === b) return d.get(s);
    for (const t of knightMoves(s)) if (!d.has(t)) { d.set(t, d.get(s) + 1); todo.push(t); }
  }
  return Infinity;
}

// ----------------------------------------------------------------- drills ---
const DEFS = {
  coord: { name: 'Coordinates', board: true, defaults: { mode: 'find', side: 'random', pieces: false, time: 60 } },
  colour: { name: 'Square colours', defaults: { time: 60 } },
  diag: { name: 'Diagonals', defaults: { time: 60 } },
  bishop: { name: 'Bishop moves', defaults: { time: 60 } },
  knight: { name: 'Knight moves', defaults: { mode: 'moves', time: 60 } },
};
export const DRILLS = Object.keys(DEFS);
/** Rows of Stats → Drills: one high score per drill, per mode of Coordinates and Knight moves, and per
 *  side for Coordinates. Runs from the first day (9 Dec 2026) didn't save their side: "either side". */
export const DRILL_ROWS = [['coord:find:white', 'Coordinates: find, White'], ['coord:find:black', 'Coordinates: find, Black'],
  ['coord:name:white', 'Coordinates: name, White'], ['coord:name:black', 'Coordinates: name, Black'],
  ['coord:find', 'Coordinates: find, either side', true], ['coord:name', 'Coordinates: name, either side', true],
  ['colour', 'Square colours'], ['diag:p', 'Diagonals'], ['bishop', 'Bishop moves'],
  ['knight:moves:p', 'Knight: all squares'], ['knight:path:p', 'Knight: journey']];
/** Since 20 Dec 2026 these score a point per square (the journey: its shortest length, less the extra
 *  jumps), where they used to score a point per question, so their high scores start afresh under a
 *  key ending in ":p". Older runs (keys without it) stay in the progress data but show nowhere
 *  (Amos: "just remove the old scores"). */
const PER_SQUARE = new Set(['diag', 'knight:moves', 'knight:path']);
const scoreKey = (id, o, side) => {
  const k = [id, o.mode, id === 'coord' ? side : null].filter(Boolean).join(':');
  return PER_SQUARE.has(k) ? `${k}:p` : k;
};
const RUN_MS = 60e3;
const MODES = {
  coord: [['find', 'Find square'], ['name', 'Name square']],
  knight: [['moves', 'All squares'], ['path', 'Journey']],
};
function describe(id, o) {
  if (id === 'coord') return o.mode === 'find'
    ? 'A square is named on the board: click it. The board shows no coordinates.'
    : 'A square lights up on the board: type its name, or tap its letter and number.';
  if (id === 'colour') return 'A square is named: is it light or dark? Tap the white or black box, or press ← for light and → for dark. A wrong answer costs a point. No board.';
  if (id === 'diag') return 'A square is named: give both diagonals through it, end to end, in any order. For e3: c1 to h6 and a7 to g1. A point for every right square. No board.';
  if (id === 'bishop') return 'Two squares of one colour: through which square can a bishop go from one to the other in two moves? Give both; if there is only one, leave the second box empty. One time in ten the squares differ in colour: then press Impossible! No board.';
  return o.mode === 'moves'
    ? 'A knight stands on a square: enter every square it can jump to, in any order, then press Next. A point for every right square. No board.'
    : 'Take a knight from the first square to the second, one jump at a time. Any route counts: you score the length of the shortest route, less a point for every extra jump (at least 1 point). No board.';
}
const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR', EMPTY_FEN = '8/8/8/8/8/8/8/8';
const fmtTime = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** Fill in and update the drill settings (S.dr). Runs at start and again after settings come from
 *  a backup file, which may be older than the drills. */
export function drillSettings(S) {
  S.dr = { cur: 'coord', ...(S.dr && typeof S.dr === 'object' ? S.dr : {}) };
  if (!DEFS[S.dr.cur]) S.dr.cur = 'coord';
  for (const [k, d] of Object.entries(DEFS)) S.dr[k] = { ...d.defaults, ...(S.dr[k] || {}) };
  if (!S.dr.sideV) { S.dr.coord.side = 'random'; S.dr.sideV = 1; }   // the first preview started on White
}

export function initDrills(ctx) {
  // ctx: { settings, save(), progress (getter), saveProgress(), boardLook(el) }
  const S = ctx.settings;
  drillSettings(S);
  let phase = 'intro';   // 'intro' (options + Start) | 'run' | 'done' (result)
  let R = null;          // the run: { id, o, key, timed, t0, end, right, bad, … the question }
  let timer = 0, lockTimer = 0, shown = false;
  const cur = () => S.dr.cur, opts = () => S.dr[cur()];
  const timedOpts = (id, o) => o.time > 0;

  // the board of the coordinates drill (no coordinates on it, ever)
  const boardEl = $('dr-board'), ov = $('dr-ov');
  const cg = makeBoard(boardEl, { viewOnly: true, coordinates: false, fen: EMPTY_FEN, orientation: 'white',
    animation: { enabled: false }, drawable: { enabled: false } });
  ctx.boardLook(boardEl);
  // the side you play: a random one is picked when the run starts; the line under the board says
  // which once you've started (not on the start screen)
  const side = () => R?.side || (opts().side === 'black' ? 'black' : 'white');
  function setBoard() {
    if (cur() !== 'coord') return;
    const s = side();
    cg.set({ orientation: s, fen: opts().pieces ? START_FEN : EMPTY_FEN });
    // the board's own king (white or black), so it looks the same in light and dark mode
    $('dr-side').innerHTML = `<span class="cg-wrap dr-king" aria-hidden="true"><piece class="king ${s}"></piece></span>You play the ${s} pieces`;
    $('dr-side').parentElement.hidden = !R;
  }
  // where a square is on the board, in % of its size
  const place = (s) => {
    const [f, r] = fr(s), white = side() === 'white';
    return `left:${(white ? f : 7 - f) * 12.5}%;top:${(white ? 7 - r : r) * 12.5}%`;
  };
  function squareAt(e) {
    const b = boardEl.getBoundingClientRect();
    const x = Math.floor(((e.clientX - b.left) / b.width) * 8), y = Math.floor(((e.clientY - b.top) / b.height) * 8);
    if (x < 0 || x > 7 || y < 0 || y > 7) return null;
    return side() === 'white' ? sq(x, 7 - y) : sq(7 - x, y);
  }
  function flashSquare(s, cls) {
    const d = document.createElement('div');
    d.className = `dr-flash ${cls}`; d.style.cssText = place(s);
    ov.append(d);
    setTimeout(() => d.remove(), 350);
  }

  // ------------------------------------------------------------ screens --
  function renderIntro() {
    const id = cur(), o = opts(), d = DEFS[id];
    $('dr-name').textContent = d.name;
    $('dr-desc').textContent = describe(id, o);
    const seg = (k, list, label) => `<div class="seg dr-seg" role="group" aria-label="${label}" data-k="${k}">${list.map(([v, t]) =>
      `<button type="button" data-v="${v}" aria-pressed="${String(o[k]) === String(v)}">${t}</button>`).join('')}</div>`;
    let h = '';
    if (MODES[id]) h += seg('mode', MODES[id], 'Mode');
    if (id === 'coord') {
      h += seg('side', [['white', 'White'], ['random', 'Random'], ['black', 'Black']], 'Board side');
      h += `<label class="row check dr-check"><input type="checkbox" id="dr-pieces"${o.pieces ? ' checked' : ''}> Show pieces</label>`;
    }
    h += seg('time', [[60, '1:00'], [0, '∞']], 'Time');
    $('dr-opts').innerHTML = h;
    const best = (side) => drillStats(ctx.progress, scoreKey(id, o, side));
    let line;
    if (!timedOpts(id, o)) line = 'Without a clock: practice, not counted for the high score.';
    else if (id === 'coord' && o.side === 'random') {   // the side is picked at Start: both high scores
      const w = best('white'), b = best('black');
      line = w || b ? `High scores: White ${w ? w.best : '—'} · Black ${b ? b.best : '—'}` : 'No high score yet.';
    } else {
      const st = best(o.side);
      line = st ? `High score: ${st.best} · ${plural(st.n, 'run')}` : 'No high score yet.';
    }
    $('dr-best').textContent = line;
    showPhase('intro');
    setBoard();
    ov.innerHTML = '';
  }
  function showPhase(p) {
    phase = p;
    $('dr-intro').hidden = p !== 'intro';
    $('dr-play').hidden = p !== 'run';
    $('dr-result').hidden = p !== 'done';
    $('pane-drills').classList.toggle('dr-running', p === 'run');
    boardEl.closest('.board-wrap').classList.toggle('dr-live', p === 'run' && cur() === 'coord' && opts().mode === 'find');
  }

  // --------------------------------------------------------------- runs --
  function start() {
    clearTimeout(lockTimer);
    const id = cur(), o = { ...opts() };
    const t0 = Date.now();
    R = { id, o, timed: timedOpts(id, o), t0, end: t0 + RUN_MS, right: 0, bad: 0, buf: '', lock: false };
    if (id === 'coord') {
      R.side = o.side === 'random' ? pick(['white', 'black']) : o.side;
      R.next = pick(ALL);
    }
    R.key = scoreKey(id, o, R.side);   // Coordinates: one high score per side
    showPhase('run');
    setBoard();
    // ∞: no clock at all
    $('dr-time').textContent = fmtTime(RUN_MS);
    $('dr-time').hidden = $('dr-bar').hidden = !R.timed;
    $('dr-time').classList.remove('low');
    $('dr-bar').firstElementChild.style.width = '100%';
    const pad = (id === 'coord' && o.mode === 'name') || ['diag', 'bishop', 'knight'].includes(id);
    $('dr-pad').hidden = !pad;
    $('dr-play').dataset.d = id;
    // ⌫ where a square can be taken back (Backspace works everywhere); a new letter replaces a letter
    $('dr-back').hidden = !(id === 'bishop' || (id === 'knight' && o.mode === 'path'));
    $('dr-colours').hidden = id !== 'colour';
    $('dr-next').hidden = !(id === 'bishop' || (id === 'knight' && o.mode === 'moves'));
    $('dr-impossible').hidden = id !== 'bishop';
    $('dr-acts').hidden = $('dr-back').hidden && $('dr-next').hidden;
    // phones: the Start button is below the board; the run starts at the top of the page
    if (window.matchMedia?.('(max-width: 899px)').matches) window.scrollTo(0, 0);
    newQuestion();
    clearInterval(timer);
    if (R.timed) { timer = setInterval(tick, 100); tick(); }
  }
  function tick() {
    if (!R || phase !== 'run' || !R.timed) return;
    const left = R.end - Date.now();
    $('dr-time').textContent = fmtTime(left);
    $('dr-time').classList.toggle('low', left < 10e3);
    $('dr-bar').firstElementChild.style.width = `${Math.max(0, (100 * left) / RUN_MS)}%`;
    if (left <= 0) finish('time');
  }
  const score = () => (R.id === 'colour' ? Math.max(0, R.right - R.bad) : R.right);
  function finish(why) {
    clearInterval(timer); clearTimeout(lockTimer);
    if (!R) return;
    const s = score(), counted = R.timed && why === 'time';
    const before = drillStats(ctx.progress, R.key);
    played('drills', null, counted);
    if (counted) {
      const p = ctx.progress;
      (p.drills ||= []).push({ u: newId(), t: Date.now(), d: R.key, s, m: R.bad });
      ctx.saveProgress();
    }
    $('dr-res-title').textContent = why === 'time' ? "Time's up" : 'Stopped';
    $('dr-res-score').textContent = s;
    $('dr-res-mist').textContent = plural(R.bad, 'mistake');
    let note;
    if (!counted) note = R.timed ? 'Stopped early: not counted for the high score.' : 'Practice without a clock: not counted for the high score.';
    else if (!before || s > before.best) note = before ? `New high score! (was ${before.best})` : 'Your first high score!';
    else note = `High score: ${before.best}`;
    $('dr-res-note').textContent = note;
    $('dr-res-note').classList.toggle('good', counted && (!before || s > before.best));
    ov.innerHTML = '';
    showPhase('done');
  }
  function abort() {
    clearInterval(timer); clearTimeout(lockTimer);
    R = null;
    if (phase !== 'intro') renderIntro();
  }

  // ---------------------------------------------------------- questions --
  function newQuestion() {
    R.buf = ''; R.lock = false;
    $('dr-fb').textContent = ''; $('dr-fb').className = 'feedback';
    const id = R.id;
    if (id === 'coord') { R.q = R.next; R.next = other(R.q); }
    else if (id === 'colour') R.q = other(R.q);
    else if (id === 'diag') {
      R.asked = (R.asked || 0) + 1;
      const edge = R.asked > DIAG_FIRST_INNER && Math.random() < DIAG_EDGE_ODDS;
      R.q = other(R.q, edge ? DIAG_EDGE : DIAG_INNER); R.D = diagonals(R.q); R.slots = [];
    }
    else if (id === 'bishop') {
      let a, b;
      R.imp = Math.random() < 0.1;
      do { a = pick(ALL); b = pick(ALL); } while (a === b || (R.imp ? isLight(a) === isLight(b) : isLight(a) !== isLight(b) || sameDiagonal(a, b)));
      R.q = [a, b]; R.via = R.imp ? [] : bishopVia(a, b); R.slots = [null, null];
    } else if (R.o.mode === 'moves') { R.q = other(R.q); R.moves = knightMoves(R.q); R.slots = []; }
    else {
      let a, b;
      do { a = pick(ALL); b = pick(ALL); } while (knightDist(a, b) < 2);
      R.q = [a, b]; R.slots = [a];   // the journey so far, from the first square
    }
    render();
  }
  function slot(v, active, cls = '') {
    return `<span class="dr-slot${v ? ` ${cls}` : active ? ' on' : ''}">${esc(v || (active ? R.buf : ''))}</span>`;
  }
  function render() {
    const id = R.id, q = $('dr-q'), sl = $('dr-slots');
    $('dr-score').textContent = score();
    $('dr-mist').textContent = R.bad ? `${R.bad} ✗` : '';
    let qh = '', sh = '';
    if (id === 'coord') {
      if (R.o.mode === 'find') {
        ov.innerHTML = `<div class="dr-big"><span>${R.q}</span><small>${R.next}</small></div>`;
      } else {
        ov.innerHTML = `<div class="dr-hl" style="${place(R.q)}"></div>`;
        sh = slot(null, true);
      }
    } else if (id === 'colour') qh = R.q;
    else if (id === 'diag') {
      qh = R.q;
      const i = R.slots.length, s = (k) => slot(R.slots[k], i === k, 'ok');
      sh = `<span class="dr-pair">${s(0)} to ${s(1)}</span><span class="dr-pair">and ${s(2)} to ${s(3)}</span>`;
    } else if (id === 'bishop') {
      qh = `${R.q[0]} <span class="dr-arrow">→</span> ${R.q[1]}`;
      const i = R.slots.indexOf(null);
      sh = `<span class="dr-pair">via ${slot(R.slots[0], i === 0, 'set')} or ${slot(R.slots[1], i === 1, 'set')}</span>`;
    } else if (R.o.mode === 'moves') {
      qh = `<span class="dr-pc">♘</span>${R.q}`;
      sh = R.slots.map((s) => slot(s, false, 'ok')).join('') + slot(null, true);
    } else {
      qh = `<span class="dr-pc">♘</span>${R.q[0]} <span class="dr-arrow">→</span> ${R.q[1]}`;
      sh = `<span class="dr-from">${R.q[0]}</span>${R.slots.slice(1).map((s) => `<span class="dr-arrow">→</span>${slot(s, false, 'ok')}`).join('')}<span class="dr-arrow">→</span>${slot(null, true)}`;
    }
    q.innerHTML = qh; q.hidden = !qh;
    sl.innerHTML = sh; sl.hidden = !sh;
  }
  function flash(el, cls) {
    el.classList.remove('good', 'bad');
    void el.offsetWidth;   // restart the animation
    el.classList.add(cls);
  }
  function right(points = 1) {
    R.right += points;
    flash($('dr-play'), 'good');
    newQuestion();
  }
  function wrong(show = '', thenNext = false) {
    R.bad++;
    flash($('dr-play'), 'bad');
    if (show) { $('dr-fb').textContent = show; $('dr-fb').className = 'feedback bad'; }
    if (!thenNext) { render(); return; }
    R.lock = true; R.buf = '';
    render();
    lockTimer = setTimeout(() => { if (R && phase === 'run') newQuestion(); }, 1400);
  }

  // a whole square was typed or tapped
  function enter(s) {
    const id = R.id;
    if (id === 'coord') return s === R.q ? right() : wrong();
    if (id === 'diag') {
      const e = [...R.slots, s];
      // fits if the first pair is one of the two diagonals (either end first) and the second pair the other
      const fits = [0, 1].some((k) => e.every((x, i) => {
        const pair = R.D[i < 2 ? k : 1 - k];
        return i % 2 === 0 ? pair.includes(x) : x === (pair[0] === e[i - 1] ? pair[1] : pair[0]);
      }));
      if (!fits) return wrong();
      R.slots.push(s); R.right++;   // a point per square
      return R.slots.length === 4 ? right(0) : render();
    }
    if (id === 'bishop') {
      const i = R.slots.indexOf(null);
      if (i < 0) return;
      R.slots[i] = s;
      return render();
    }
    if (R.o.mode === 'moves') {
      if (R.slots.includes(s)) { $('dr-fb').textContent = `${s} is in already.`; $('dr-fb').className = 'feedback'; return render(); }
      if (!R.moves.includes(s)) return wrong();
      R.slots.push(s); R.right++;   // a point per square
      $('dr-fb').textContent = '';
      return render();
    }
    if (!knightMoves(R.slots[R.slots.length - 1]).includes(s)) return wrong();
    if (s === R.q[1]) {
      // the jumps of the route you ended with (a jump taken back with ⌫ doesn't count)
      const n = R.slots.length, best = knightDist(R.q[0], R.q[1]), pts = journeyPoints(n, best);
      right(pts);
      $('dr-fb').textContent = n > best ? `+${pts}: done in ${n} jumps (shortest: ${best}).` : `+${pts}: the shortest route!`;
      $('dr-fb').className = n > best ? 'feedback' : 'feedback good';
      return;
    }
    R.slots.push(s);
    return render();
  }
  function type(ch) {
    if (!R || R.lock) return;
    if (FILES.includes(ch)) { R.buf = ch; return render(); }
    if (/^[1-8]$/.test(ch) && R.buf.length === 1) { const s = R.buf + ch; R.buf = ''; enter(s); }
  }
  function back() {
    if (!R || R.lock) return;
    if (R.buf) R.buf = '';
    else if (R.id === 'bishop') { const i = R.slots.indexOf(null), k = i < 0 ? 1 : i - 1; if (k >= 0) R.slots[k] = null; }
    else if (R.id === 'knight' && R.o.mode === 'path' && R.slots.length > 1) R.slots.pop();   // take back a jump
    render();
  }
  function next() {
    if (!R || R.lock) return;
    if (R.id === 'bishop') {
      const got = [...new Set(R.slots.filter(Boolean))].sort().join(' '), want = [...R.via].sort().join(' ');
      if (R.imp) return wrong(`Impossible: ${R.q[0]} is ${isLight(R.q[0]) ? 'light' : 'dark'}, ${R.q[1]} is ${isLight(R.q[1]) ? 'light' : 'dark'}.`, true);
      return got === want ? right() : wrong(`Via ${R.via.join(' or ')}.`, true);
    }
    if (R.id === 'knight' && R.o.mode === 'moves') {
      const missed = R.moves.filter((s) => !R.slots.includes(s));
      return missed.length ? wrong(`Missed: ${missed.join(', ')}.`, true) : right(0);   // the squares scored already
    }
  }
  function impossible() {
    if (!R || R.lock || R.id !== 'bishop') return;
    if (R.imp) right(); else wrong(`Possible: via ${R.via.join(' or ')}.`, true);
  }
  function colour(light) {
    if (!R || R.id !== 'colour') return;
    if (isLight(R.q) === light) right(); else { wrong(); newQuestion(); }
  }

  // ------------------------------------------------------------ binding --
  $('dr-opts').onclick = (e) => {
    const b = e.target.closest('.dr-seg button'); if (!b) return;
    const k = b.closest('.dr-seg').dataset.k;
    opts()[k] = k === 'time' ? Number(b.dataset.v) : b.dataset.v;
    ctx.save(); renderIntro();
  };
  $('dr-opts').onchange = (e) => { if (e.target.id === 'dr-pieces') { opts().pieces = e.target.checked; ctx.save(); setBoard(); } };
  $('dr-start').onclick = start;
  $('dr-again').onclick = start;
  $('dr-options').onclick = () => { R = null; renderIntro(); };
  $('dr-stop').onclick = () => finish('stop');
  $('dr-next').onclick = next;
  $('dr-impossible').onclick = impossible;
  $('dr-back').onclick = back;
  $('dr-light').onclick = () => colour(true);
  $('dr-dark').onclick = () => colour(false);
  const pad = $('dr-pad');
  pad.innerHTML = [...FILES, ...'12345678'].map((c) => `<button type="button" data-k="${c}">${c}</button>`).join('');
  pad.onclick = (e) => { const b = e.target.closest('button'); if (b) type(b.dataset.k); };
  // the letter, number and colour buttons don't take the focus (no focus ring, Enter stays Next)
  for (const el of [pad, $('dr-colours'), $('dr-acts')]) el.addEventListener('mousedown', (e) => e.preventDefault());
  boardEl.closest('.board-wrap').addEventListener('pointerdown', (e) => {
    if (phase !== 'run' || R?.id !== 'coord' || R.o.mode !== 'find' || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const s = squareAt(e); if (!s) return;
    e.preventDefault();
    if (s === R.q) { flashSquare(s, 'good'); right(); } else { flashSquare(s, 'bad'); wrong(); }
  });
  document.addEventListener('keydown', (e) => {
    if (!shown || e.metaKey || e.ctrlKey || e.altKey || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    if (document.querySelector('.more-menu:not([hidden])')) return;
    // Enter always means Start / Next here, also when a button you clicked last still has the focus
    if (phase !== 'run') {
      if (e.key === 'Enter') { e.preventDefault(); start(); }
      return;
    }
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (R.id === 'colour') {
      if (k === 'ArrowLeft' || k === 'l') { e.preventDefault(); colour(true); }
      else if (k === 'ArrowRight' || k === 'd') { e.preventDefault(); colour(false); }
    } else if (/^[a-h1-8]$/.test(k)) { e.preventDefault(); type(k); }
    else if (k === 'Backspace') { e.preventDefault(); back(); }
    else if (k === 'Enter') { e.preventDefault(); next(); }
    if (k === 'Escape') { e.preventDefault(); finish('stop'); }
  });

  return {
    get state() { return { phase, run: R && { ...R }, cur: cur(), opts: { ...opts() } }; },
    /** Does the drill on show use the board? (Coordinates only.) */
    hasBoard: () => !!DEFS[cur()].board,
    select(id) {
      if (!DEFS[id]) return;
      if (phase === 'run') abort();
      S.dr.cur = id; ctx.save();
      R = null; renderIntro();
    },
    show() { shown = true; if (phase !== 'run') renderIntro(); },
    hide() { shown = false; if (phase === 'run') abort(); },
    name: (id = cur()) => DEFS[id].name,
    /** Stats → Drills: best, average of the last 10 and number of 1:00 runs per drill. */
    renderStats(tbody) {
      tbody.innerHTML = DRILL_ROWS.map(([k, label, onlyIfPlayed]) => {
        const st = drillStats(ctx.progress, k);
        if (onlyIfPlayed && !st) return '';
        return `<tr><td>${esc(label)}</td><td>${st ? st.best : '—'}</td><td>${st ? st.avg.toFixed(1).replace(/\.0$/, '') : '—'}</td><td>${st ? st.n : 0}</td></tr>`;
      }).join('');
    },
    /** For tests: the answer to the question on show. */
    answer() {
      if (!R) return null;
      if (R.id === 'coord' || R.id === 'colour') return R.q;
      if (R.id === 'diag') return R.D;
      if (R.id === 'bishop') return R.imp ? 'impossible' : R.via;
      return R.o.mode === 'moves' ? R.moves : R.q;
    },
  };
}
