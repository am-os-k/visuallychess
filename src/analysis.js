// Looking back after a puzzle, an exercise or a game: step through the moves, try other moves on
// the board (they make a side line; the game itself stays as it was), and switch on Stockfish to
// see its best moves as arrows, with the evaluation. One instance per board (or per panel), opened
// when the game is over and closed when a new one starts. All boards share one Stockfish.
import { Chess } from 'chess.js';
import { Engine } from './engine.js';
import { esc, dests } from './util.js';

const SEARCH_MS = 1200;      // per position; results are kept, so stepping back and forth is instant
export const MAX_LINES = 3;  // more lines split the same search time and crowd the board
const ARROW = 'paleBlue';    // Lichess-style engine arrows: the best one widest
const WIDTHS = [15, 10, 7];
const PV_PLIES = 6;          // moves shown per line


// ------------------------------------------------------------ shared engine ---
// Only the newest position asked for is searched: a newer request stops the running search. When
// nothing is asked, the positions queued to look ahead (the next moves of the game shown) are searched
// one by one, so stepping forward through a game is instant once they are done.
let engine = null, busy = false, want = null, cut = false, running = null;
let ahead = [];              // [{ fen, n }] to search when nothing else waits
const cache = new Map();     // `${fen}|${lines}` → full-length result
function analyse(fen, n, cb) {
  const hit = fromStored(fen, n) || cache.get(`${fen}|${n}`);
  if (hit) { cb(hit); return; }
  // already being searched ahead: that search is the answer
  if (busy && !cut && !running.cb && running.fen === fen && running.n === n) { running.cb = cb; return; }
  want = { fen, n, cb };
  if (busy) { cut = true; engine.stop(); return; }
  run();
}
function cancelAnalysis() { want = null; ahead = []; if (busy) { cut = true; engine.stop(); } }
function lookAhead(list) { ahead = list; if (!busy) run(); }
const known = (j) => !!fromStored(j.fen, j.n) || cache.has(`${j.fen}|${j.n}`);
function run() {
  let job = want; want = null;
  while (!job && ahead.length) { const j = ahead.shift(); if (!known(j)) job = { ...j, cb: null }; }
  if (!job) return;
  busy = true; cut = false; running = job;
  engine ||= new Engine();
  engine.search(job.fen, `movetime ${SEARCH_MS}`, job.n).then((r) => {
    busy = false;
    if (!cut) {
      cache.set(`${job.fen}|${job.n}`, r);
      if (cache.size > 2000) cache.delete(cache.keys().next().value);
      job.cb?.(r);
    }
    run();
  }, (e) => { busy = false; ahead = []; job.cb?.(null, e); run(); });
}

// ------------------------------------------------------- stored evaluations ---
// Positions searched deeply beforehand on a computer (the Memorisation games: tools/memo_evals.mjs):
// shown at once, without starting Stockfish. key: the first four fields of the FEN;
// row: [depth, score, pv, score, pv, …], best line first, score from the side to move: centipawns or
// "#3" / "#-2" (mate), pv: UCI moves separated by spaces.
const stored = new Map();
export function addStoredEvals(rows) { for (const k of Object.keys(rows || {})) stored.set(k, rows[k]); }
function fromStored(fen, n) {
  const row = stored.get(fen.split(' ').slice(0, 4).join(' '));
  if (!row) return null;
  const lines = [];
  for (let i = 1; i + 1 < row.length && lines.length < n; i += 2) {
    const s = row[i];
    lines.push({ score: typeof s === 'string' ? { mate: Number(s.slice(1)) } : { cp: s }, depth: row[0], pv: String(row[i + 1]).split(' ') });
  }
  return lines.length ? { best: lines[0].pv[0], score: lines[0].score, depth: row[0], pv: lines[0].pv, lines, stored: true } : null;
}

// ------------------------------------------------------------------ helpers ---
/** Evaluation from White's side, like Lichess: +1.2, −0.4, #3 (White mates in 3), #-2. */
export function fmtScore(score, fen) {
  if (!score) return '';
  const sign = fen.split(' ')[1] === 'w' ? 1 : -1;
  if (score.mate != null) return `#${score.mate * sign}`;
  const v = (score.cp * sign) / 100;
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}`;
}
function endText(c) {
  if (c.isCheckmate()) return 'Checkmate';
  if (c.isStalemate()) return 'Stalemate';
  if (c.isInsufficientMaterial()) return 'Draw: insufficient material';
  if (c.isDraw()) return 'Draw';
  return '';
}
const uciMove = (u) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || undefined });
/** "12. Nf3 d5 13. c4" for the first few moves of an engine line. */
function pvText(fen, pv) {
  const c = new Chess(fen);
  let out = '';
  for (const u of pv.slice(0, PV_PLIES)) {
    const white = c.turn() === 'w', n = c.moveNumber();
    let m;
    try { m = c.move(uciMove(u)); } catch { break; }
    out += white ? `${n}. ${m.san} ` : !out ? `${n}… ${m.san} ` : `${m.san} `;
  }
  return out.trim();
}

/**
 * cg: the board; box: element (under the board) for the move buttons, the Stockfish switch and lines,
 * and the side line; settings/save: the app settings (engineOn and engineLines are remembered);
 * nav: ⏮ ◀ ▶ ⏭ buttons in the box, or navEl: the mode's own buttons, moved into the box so the switch
 * sits right next to them; keys: handle ← → Home End itself; onView({k, vi, inLine}): the mode marks
 * the current move in its list; ahead: while a game position is shown, search the game's next positions
 * too (stepping forward is then instant); stored: () => a promise that loads stored evaluations
 * (addStoredEvals), waited for before Stockfish is asked the first time.
 */
export function createAnalysis({ cg, box, settings, save, nav = false, navEl = null, keys = false, onView = () => {}, ahead: goAhead = false, stored: loadStored = null }) {
  let st = null;        // { fens, moves, k, line, vi, orientation }
  let saved = null;     // board settings to put back on close
  let result = null;    // { fen, n, r } Stockfish for the shown position
  let error = '';
  let stale = false;    // something changed while the board was hidden
  box.hidden = true;
  // the parts: [buttons · Stockfish switch · depth] [lines] [your line or a tip]
  if (navEl) navEl.remove();
  box.innerHTML = `<div class="an-top"><span class="an-navslot"></span>
      <label class="an-switch"><input type="checkbox" class="an-on"><span class="an-knob" aria-hidden="true"></span>Stockfish</label>
      <span class="an-out" aria-live="polite"></span></div>
    <div class="an-lines"></div><div class="an-foot"></div>`;
  const slot = box.querySelector('.an-navslot');
  if (navEl) { navEl.hidden = false; slot.append(navEl); }
  else if (nav) slot.innerHTML = `<span class="review an-nav"><button type="button" data-a="first" aria-label="First position">⏮</button><button type="button" data-a="prev" aria-label="Previous move">◀</button><button type="button" data-a="next" aria-label="Next move">▶</button><button type="button" data-a="last" aria-label="Last position">⏭</button></span>`;
  else slot.remove();
  // back in view (another tab or mode was shown): catch up
  new ResizeObserver(() => {
    if (!st || box.offsetParent === null || !stale) return;
    stale = false; draw(false);
  }).observe(box);
  // settings changed elsewhere (number of lines)
  document.addEventListener('vc:engine', () => { if (!st) return; if (box.offsetParent === null) stale = true; else draw(false); });

  const nLines = () => Math.max(1, Math.min(MAX_LINES, Number(settings.engineLines) || 1));
  const displayed = () => (st.vi ? st.line[st.vi - 1].fen : st.fens[st.k]);
  const lastMove = () => {
    const m = st.vi ? st.line[st.vi - 1] : st.moves[st.k - 1];
    return m ? [m.from, m.to] : undefined;
  };
  const same = (a, b) => !!a && !!b && a.from === b.from && a.to === b.to && (a.promotion || '') === (b.promotion || '');
  const current = () => (st && settings.engineOn && result && result.fen === displayed() ? result.r : null);

  function open({ startFen, sans, k = sans.length, orientation = 'white' }) {
    const c = new Chess(startFen), fens = [c.fen()], moves = [];
    for (const s of sans) {
      let m;
      try { m = c.move(s); } catch { break; }   // never let a bad move list break the end of a game
      moves.push({ san: m.san, from: m.from, to: m.to, promotion: m.promotion }); fens.push(c.fen());
    }
    if (!st) {
      saved = { viewOnly: cg.state.viewOnly, after: cg.state.movable.events.after,
        premove: cg.state.premovable.enabled, drawVisible: cg.state.drawable.visible };
    }
    st = { fens, moves, k: Math.max(0, Math.min(moves.length, k)), line: [], vi: 0, orientation };
    cg.setReview?.(true);    // moves on the board work here even with both switched off in Settings
    box.hidden = false;
    draw(false);
    // chessground binds the board's mouse/touch handlers and creates the arrow layer only when it
    // (re)draws a board that is movable and shows shapes, so a board that was view-only is redrawn.
    // (Its document-level handlers exist only if the board was created movable: see main.js.)
    if (saved.viewOnly || !saved.drawVisible) cg.redrawAll();
  }
  function close() {
    if (!st) return;
    st = null; result = null; error = '';
    cancelAnalysis();
    cg.setReview?.(false);
    cg.setAutoShapes([]);
    cg.set({ viewOnly: saved.viewOnly, movable: { color: undefined, dests: new Map(), events: { after: saved.after } },
      premovable: { enabled: saved.premove }, drawable: { visible: saved.drawVisible } });
    box.hidden = true;
    box.querySelector('.an-lines').innerHTML = ''; box.querySelector('.an-foot').innerHTML = ''; box.querySelector('.an-out').innerHTML = '';
  }

  function draw(animate = true) {
    const fen = displayed(), c = new Chess(fen), turn = c.turn() === 'w' ? 'white' : 'black';
    const over = c.isGameOver();
    cg.set({ fen, orientation: st.orientation, turnColor: turn, lastMove: lastMove(),
      check: c.inCheck() ? turn : false, viewOnly: false, animation: { enabled: animate },
      movable: { free: false, color: over ? undefined : turn, dests: over ? new Map() : dests(c), showDests: false, events: { after: onMove } },
      premovable: { enabled: false }, drawable: { visible: true } });
    result = null; error = '';
    renderBox();
    shapes();
    onView({ k: st.k, vi: st.vi, inLine: st.line.length > 0 });
    if (settings.engineOn && !over) ask(fen);
  }
  function ask(fen) {
    const go = () => {
      if (!st || displayed() !== fen || !settings.engineOn) return;
      const n = nLines();
      analyse(fen, n, (r, e) => {
        if (!st || displayed() !== fen) return;
        if (!r) { error = `Stockfish couldn't start (${e?.message || 'unknown error'}).`; renderOut(); return; }
        result = { fen, n, r };
        renderOut(); shapes();
      });
      // the game's next positions, searched while you look at this one
      if (goAhead && !st.vi) lookAhead(st.fens.slice(st.k + 1).filter((f) => !new Chess(f).isGameOver()).map((f) => ({ fen: f, n })));
    };
    if (loadStored) loadStored().then(go, go); else go();
  }
  function shapes() {
    if (box.offsetParent === null) { stale = true; return; }   // a hidden board would draw arrows with no size
    const r = current();
    const lines = r ? (r.lines?.length ? r.lines : [{ pv: [r.best] }]) : [];
    cg.setAutoShapes(lines.filter((l) => l.pv?.[0] && l.pv[0] !== '(none)').slice(0, nLines()).map((l, i) => ({
      orig: l.pv[0].slice(0, 2), dest: l.pv[0].slice(2, 4), brush: ARROW, ...(i ? { modifiers: { lineWidth: WIDTHS[i] } } : {}) })));
  }

  // ---------------------------------------------------------------- moves ---
  function onMove(from, to) {
    if (!st) return;
    const c = new Chess(displayed());
    let m;
    try { m = c.move({ from, to, promotion: 'q' }); } catch { draw(false); return; }
    play(m, c.fen());
  }
  function play(m, fen) {
    if (st.vi < st.line.length && same(st.line[st.vi], m)) st.vi++;                       // along your line
    else if (!st.line.length && same(st.moves[st.k], m)) st.k++;                         // the game move
    else {                                                                               // a new side line
      st.line = st.line.slice(0, st.vi);
      st.line.push({ san: m.san, from: m.from, to: m.to, promotion: m.promotion, fen });
      st.vi++;
    }
    draw(false);
  }
  function playLine(i) {
    const r = current(), u = r?.lines?.[i]?.pv?.[0] || (i === 0 ? r?.best : null);
    if (!u) return;
    const c = new Chess(displayed());
    let m;
    try { m = c.move(uciMove(u)); } catch { return; }
    play(m, c.fen());
  }
  function goto(k) { if (!st) return; st.k = Math.max(0, Math.min(st.moves.length, k)); st.line = []; st.vi = 0; draw(); }
  function prev() {
    if (!st) return;
    if (st.vi > 0) st.vi--;
    else if (st.k > 0) { st.k--; st.line = []; } else return;
    draw();
  }
  function next() {
    if (!st) return;
    if (st.vi < st.line.length) st.vi++;
    else if (!st.line.length && st.k < st.moves.length) st.k++; else return;
    draw();
  }

  // --------------------------------------------------------------- render ---
  function lineHtml() {
    const [, turn, , , , full] = st.fens[st.k].split(' ');
    let n = Number(full), white = turn === 'w', html = '';
    st.line.forEach((m, i) => {
      if (white) html += `<span class="n">${n}.</span>`;
      else if (i === 0) html += `<span class="n">${n}…</span>`;
      html += `<span class="m${i + 1 === st.vi ? ' cur' : ''}" data-v="${i + 1}">${esc(m.san)}</span> `;
      if (!white) n++;
      white = !white;
    });
    return html;
  }
  // next to the switch: depth or a short status
  function statusHtml() {
    if (!settings.engineOn) return '';
    const c = new Chess(displayed()), end = endText(c);
    if (end) return `<b>${end}</b>`;
    if (error) return `<span class="bad">${esc(error)}</span>`;
    const r = current();
    // the first time, Stockfish downloads (1.8 MB; then it is kept, sw.js)
    return r ? `<span class="muted small">depth ${r.depth || '?'}</span>`
      : `<span class="muted small">${engine?.loaded ? 'thinking…' : 'loading Stockfish…'}</span>`;
  }
  // the best lines: eval + the first moves; tapping a line plays its first move
  function linesHtml() {
    const r = current();
    if (!r) return '';
    const fen = displayed(), lines = r.lines?.length ? r.lines : [{ score: r.score, pv: [r.best] }];
    return lines.slice(0, nLines()).map((l, i) => `<button type="button" class="an-pv" data-l="${i}" title="Play ${i ? 'this' : 'the best'} move">
      <b>${fmtScore(l.score, fen)}</b><span>${esc(pvText(fen, l.pv))}</span></button>`).join('');
  }
  function renderOut() {
    const o = box.querySelector('.an-out'); if (o) o.innerHTML = statusHtml();
    const l = box.querySelector('.an-lines'); if (l) l.innerHTML = linesHtml();
  }
  function renderBox() {
    const on = !!settings.engineOn;
    box.querySelector('.an-on').checked = on;
    box.querySelector('.an-foot').innerHTML = st.line.length
      ? `<div class="an-line"><span class="muted small">Your line:</span> ${lineHtml()}<button type="button" class="link an-back">Back to the game</button></div>`
      : '';   // no tip (saves room on phones)
    renderOut();
  }

  box.addEventListener('change', (e) => {
    if (!e.target.classList.contains('an-on') || !st) return;
    settings.engineOn = e.target.checked; save();
    result = null; error = '';
    if (settings.engineOn) { const fen = displayed(); if (!new Chess(fen).isGameOver()) ask(fen); } else cancelAnalysis();
    renderBox(); shapes();
  });
  box.addEventListener('click', (e) => {
    if (!st) return;
    const a = e.target.closest('[data-a]');
    if (a) { ({ first: () => goto(0), prev, next, last: () => goto(st.moves.length) })[a.dataset.a](); return; }
    const pv = e.target.closest('.an-pv');
    if (pv) { playLine(Number(pv.dataset.l)); return; }
    const v = e.target.closest('.an-line .m');
    if (v) { st.vi = Number(v.dataset.v); draw(); return; }
    if (e.target.closest('.an-back')) { st.line = []; st.vi = 0; draw(); }
  });
  if (keys) {
    document.addEventListener('keydown', (e) => {
      if (!st || box.offsetParent === null || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      const act = { ArrowLeft: prev, ArrowRight: next, Home: () => goto(0), End: () => goto(st.moves.length) }[e.key];
      if (act) { e.preventDefault(); act(); }
    });
  }

  return {
    open, close, goto, prev, next,
    first: () => goto(0), last: () => st && goto(st.moves.length),
    /** settings changed elsewhere (e.g. the number of lines): search the shown position again */
    refresh() { if (st) draw(false); },
    get active() { return !!st; },
    get view() { return st ? { k: st.k, vi: st.vi, inLine: st.line.length > 0, n: st.moves.length } : null; },
  };
}
