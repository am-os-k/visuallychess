// Mouse and touch moves on boards that don't show the real position: puzzles before they are
// solved, blindfold endgames and blindfold games. Drag from one square to another or click two
// squares, like on Lichess, but without any feedback about the position: the square you start
// from is highlighted whether or not a piece stands there, and that is all. No move dots, no
// piece following the pointer, no highlight under it, and the pieces drawn on the board never
// move. What an impossible move means is up to the caller (a miss in a puzzle, nothing in a game).
//
// Promotion: a pawn move to the last rank opens a Q/N/R/B picker (only then: once you have made the
// move, seeing that it is a promotion gives nothing away). Click beside it or press Esc to take the
// move back.
//
// Dragging and clicking can each be switched off in Settings (src/board.js inputPrefs).
//
// Touch screens with dragging on: the finger has to rest on the board for a moment (TOUCH_HOLD_MS)
// before a drag can start. Moving it further than TOUCH_SLOP_PX before that is a swipe: the page
// scrolls and nothing is played. A tap is a click, as before. The square lights up once the drag
// can start (or when a tap selects it). A second tap only plays the move when the finger is lifted
// without swiping, so scrolling with a square selected plays nothing either. Mouse: unchanged.
import { inputPrefs, TOUCH_HOLD_MS, TOUCH_SLOP_PX } from './board.js';

const DRAG_PX = 4;                                   // movement that turns a press into a drag
const PROMO = ['queen', 'knight', 'rook', 'bishop']; // picker order, as on Lichess
const LETTER = { queen: 'q', knight: 'n', rook: 'r', bishop: 'b' };

/**
 * cg: the chessground board, el: its element.
 * active(): does the board take moves now. color(): 'white' or 'black', the side you play.
 * promotes(from, to): is it a pawn promoting (asks the real position).
 * onMove({ from, to, promotion }): a move was made; the caller checks it.
 */
export function blindInput(cg, el, { active, color, promotes, onMove }) {
  let sel = null;        // square picked by a first click, waiting for the second
  let press = null;      // pointer down on the board: { id, from, x, y, moved, wasSel, touch, second, armed, timer }
  let promo = null;      // the open promotion picker
  let marked = false;
  el.classList.add('vc-input');

  const picker = () => (promo && promo.isConnected ? promo : null);
  function squareAt(x, y) {
    const b = el.querySelector('cg-board');
    if (!b) return null;
    const r = b.getBoundingClientRect();
    if (!r.width || x < r.left || y < r.top || x >= r.right || y >= r.bottom) return null;
    const f = Math.min(7, Math.floor(((x - r.left) / r.width) * 8));
    const k = Math.min(7, Math.floor(((y - r.top) / r.height) * 8));
    const white = cg.state.orientation === 'white';
    return 'abcdefgh'[white ? f : 7 - f] + (white ? 8 - k : k + 1);
  }
  // the highlight lives in chessground's own square layer, under the pieces
  function mark(sq) {
    if (!sq && !marked) return;
    marked = !!sq;
    cg.state.highlight.custom = sq ? new Map([[sq, 'vc-from']]) : undefined;
    cg.state.dom.redraw();
  }
  function cancel() {
    if (press) clearTimeout(press.timer);
    sel = null; press = null;
    el.classList.remove('vc-dragging');
    promo?.remove(); promo = null;
    mark(null);
  }

  function attempt(from, to) {
    if (promotes(from, to)) {
      if (!inputPrefs.autoQueen) { openPicker(from, to); return; }
      cancel(); onMove({ from, to, promotion: 'q' }); return;   // Settings: promote to a queen automatically
    }
    cancel();
    onMove({ from, to });
  }

  function openPicker(from, to) {
    sel = null; press = null;
    const white = cg.state.orientation === 'white';
    const fi = 'abcdefgh'.indexOf(to[0]);
    const col = white ? fi : 7 - fi;
    const row = white ? 8 - Number(to[1]) : Number(to[1]) - 1;   // 0 = top row
    const dir = row === 0 ? 1 : -1;                              // towards the middle of the board
    const c = color();
    promo = document.createElement('div');
    promo.className = 'vc-promo';
    promo.innerHTML = PROMO.map((p, i) => `<square data-p="${p}" style="left:${col * 12.5}%;top:${(row + dir * i) * 12.5}%"><piece class="${p} ${c}"></piece></square>`).join('');
    promo.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      const s = e.target.closest('square');
      cancel();
      if (s && active()) onMove({ from, to, promotion: LETTER[s.dataset.p] });
    });
    (el.querySelector('cg-container') || el).append(promo);
  }

  el.addEventListener('pointerdown', (e) => {
    if (picker()) return;
    if (!active()) { cancel(); return; }
    if (!e.isPrimary || e.button !== 0 || (!inputPrefs.drag && !inputPrefs.click)) return;
    const sq = squareAt(e.clientX, e.clientY);
    if (!sq) return;
    const touch = e.pointerType === 'touch';
    // mouse: keep the focus in the move box, select no text, and leave chessground out of it
    if (e.pointerType === 'mouse') e.preventDefault();
    if (sel && sq !== sel && !touch) { const from = sel; sel = null; attempt(from, sq); return; }   // second click
    // touch with dragging on: a drag can start only after the finger has rested for a moment
    const hold = touch && inputPrefs.drag;
    const p = press = { id: e.pointerId, from: sq, x: e.clientX, y: e.clientY, moved: false, wasSel: sel === sq,
      touch, second: touch && sel && sq !== sel ? sel : null, armed: !hold, timer: 0 };
    if (hold) p.timer = setTimeout(() => { if (press === p) { p.armed = true; mark(p.from); } }, TOUCH_HOLD_MS);
    else if (!p.second) mark(sq);
    try { el.setPointerCapture(e.pointerId); } catch { /* already released */ }
  });
  el.addEventListener('pointermove', (e) => {
    if (!press || e.pointerId !== press.id || press.moved) return;
    const d = Math.hypot(e.clientX - press.x, e.clientY - press.y);
    if (press.touch && !press.armed) { if (d > TOUCH_SLOP_PX) cancel(); return; }   // a swipe: let the page scroll
    if (press.touch && !inputPrefs.drag) { if (d > TOUCH_SLOP_PX) cancel(); return; }
    if (inputPrefs.drag && d >= DRAG_PX) { press.moved = true; el.classList.add('vc-dragging'); }
  });
  // once a touch drag has started, the page must not scroll under it (set up front: iOS needs that)
  el.addEventListener('touchmove', (e) => { if (press && press.touch && press.armed && inputPrefs.drag && e.cancelable) e.preventDefault(); }, { passive: false });
  el.addEventListener('pointerup', (e) => {
    if (!press || e.pointerId !== press.id) return;
    const p = press;
    press = null;
    clearTimeout(p.timer);
    el.classList.remove('vc-dragging');
    if (!active()) { cancel(); return; }
    const sq = squareAt(e.clientX, e.clientY);
    if (sq && sq !== p.from && p.moved) { attempt(p.from, sq); return; }   // dropped on another square
    if (p.second) { sel = null; attempt(p.second, p.from); return; }      // touch: the second tap of a click move
    // let go on the square it started from: a click (selects, or deselects if it was selected)
    if (sq === p.from && !p.wasSel && inputPrefs.click) { sel = p.from; mark(sel); return; }
    cancel();                                                             // off the board, or nothing to do
  });
  el.addEventListener('pointercancel', (e) => { if (press && e.pointerId === press.id) cancel(); });
  el.addEventListener('contextmenu', (e) => { if (press || sel) e.preventDefault(); });
  // a click anywhere else, or Esc, takes the selection back
  document.addEventListener('pointerdown', (e) => { if ((sel || picker()) && !el.contains(e.target)) cancel(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && (sel || press || picker())) cancel(); });

  return { cancel };
}
