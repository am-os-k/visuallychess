// Every chessboard in the app is made here (makeBoard instead of Chessground).
//
// Chessground draws arrows and circles in coordinates worked out from the board's size on screen.
// A board on a hidden tab (or the hidden board of "no board" mode) is 0×0, and a redraw there gives
// arrows with NaN coordinates: nothing visible goes wrong, but the browser logs errors. So while a
// board is hidden its arrows are set aside (kept, not drawn), and they come back as soon as the
// board is visible again. Callers use cg.setAutoShapes / cg.set exactly as before.
//
// Move input is the same on every board: dragging a piece and clicking two squares can each be
// switched off in Settings (typing always works), and no board ever shows where a piece could go
// (no move dots). Looking back after a puzzle or game there is nothing to type, so with both
// switched off, both work there (cg.setReview, called by src/analysis.js). Boards that don't show the real position (puzzles, blindfold games) take their
// mouse and touch moves through src/blindinput.js instead of chessground.
import { Chessground } from 'chessground';

// draw: arrows and circles with the right mouse button (Settings, off by default: they help you see
// what you should be picturing); autoQueen: promotions on the board without the picker.
export const inputPrefs = { drag: true, click: true, draw: false, autoQueen: false };
// Touch screens with dragging on: a drag starts only after the finger has rested on the board this
// long; moving it further than TOUCH_SLOP_PX before that is a swipe, and the page scrolls instead.
// Mouse and trackpad are not affected. Boards that hide the position: src/blindinput.js; boards
// that show it (looking back after a puzzle, the study position of an endgame): touchHold below.
export const TOUCH_HOLD_MS = 100;
export const TOUCH_SLOP_PX = 10;
const boards = new Set();
// Arrows and circles drawn with the right mouse button go away with the next left click anywhere on
// the page (on the board, a button, the move box …), not only with a click on that board.
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.ctrlKey) return;      // Ctrl-click on a Mac is a right click
    for (const b of boards) b.clearDrawn();
  }, true);
}
/** Settings → Board & input: { drag, click, draw, autoQueen } for every board, made or still to come. */
export function setInputPrefs(p) {
  Object.assign(inputPrefs, p);
  for (const b of boards) b.applyInputPrefs();
}
// No move dots, whatever a caller asks for.
function noDots(c) {
  const out = { ...c };
  if (c.movable) out.movable = { ...c.movable, showDests: false };
  if (c.premovable) out.premovable = { ...c.premovable, showDests: false };
  return out;
}

// Chessground on a touch screen takes a touch on a piece as the start of a drag at once, and the page
// can't scroll from there. Here the touch is kept from chessground: a swipe scrolls the page, a tap
// reaches it as a click (the browser's mouse events after a tap), and a finger that rests for
// TOUCH_HOLD_MS hands chessground a press at that spot, after which it drags as usual (the page
// doesn't scroll under it). Only while chessground takes moves on this board and dragging is on.
function touchHold(cg, el) {
  let t = null;   // { x, y, target, timer, armed }
  const live = () => inputPrefs.drag && cg.state.draggable.enabled && !cg.state.viewOnly && !!cg.state.movable.color;
  const stop = () => { if (t) clearTimeout(t.timer); t = null; };
  el.addEventListener('touchstart', (e) => {
    stop();
    if (e.touches.length !== 1 || !live() || !e.target.closest?.('cg-board')) return;
    e.stopPropagation();   // chessground doesn't see it: no drag, and the page may scroll
    const p = e.touches[0];
    const h = t = { x: p.clientX, y: p.clientY, target: e.target, armed: false, timer: 0 };
    h.timer = setTimeout(() => {
      if (t !== h || !live()) return;
      h.armed = true;
      h.target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: h.x, clientY: h.y, button: 0, buttons: 1 }));
    }, TOUCH_HOLD_MS);
  }, { capture: true, passive: true });
  el.addEventListener('touchmove', (e) => {
    if (!t) return;
    if (t.armed) { if (e.cancelable) e.preventDefault(); return; }   // dragging: no scrolling
    const p = e.touches[0];
    if (p && Math.hypot(p.clientX - t.x, p.clientY - t.y) > TOUCH_SLOP_PX) stop();   // a swipe
  }, { passive: false });
  // after a drag the browser must not add a click of its own; a tap (not armed) goes on as a click
  el.addEventListener('touchend', (e) => { if (t?.armed && e.cancelable) e.preventDefault(); stop(); }, { passive: false });
  el.addEventListener('touchcancel', () => { if (t?.armed) cg.cancelMove(); stop(); });
}

export function makeBoard(el, config) {
  const cg = Chessground(el, noDots({ ...config, movable: { ...config.movable, showDests: false }, trustAllEvents: true,
    draggable: { ...config.draggable, enabled: inputPrefs.drag }, selectable: { enabled: inputPrefs.click } }));
  touchHold(cg, el);
  const dr = () => cg.state.drawable;
  const shown = () => el.offsetWidth > 0;
  const setAutoShapes = cg.setAutoShapes, set = cg.set;
  let parked = null;   // { auto, user } while hidden: engine/opponent arrows and hand-drawn ones

  function park() {
    if (parked) return;
    parked = { auto: dr().autoShapes, user: dr().shapes };
    dr().autoShapes = []; dr().shapes = [];
  }
  function unpark() {
    if (!parked) return;
    dr().autoShapes = parked.auto; dr().shapes = parked.user;
    parked = null;
    cg.state.dom.bounds.clear();   // a size measured while hidden would be 0×0
  }

  cg.setAutoShapes = (shapes) => {
    if (shown()) { unpark(); setAutoShapes(shapes); }
    else { park(); parked.auto = shapes; }
  };
  cg.set = (c) => {
    if (parked && c.fen) parked.user = [];   // a new position clears hand-drawn arrows, as chessground does
    set(noDots(c));
  };
  cg.clearDrawn = () => {
    if (!shown()) { park(); parked.user = []; return; }   // a hidden board: no redraw (NaN arrows)
    if (parked) parked.user = [];
    if (dr().shapes.length || dr().current) { dr().current = undefined; cg.setShapes([]); }
  };
  let review = false;
  cg.applyInputPrefs = () => {
    const none = !inputPrefs.drag && !inputPrefs.click;
    const drag = inputPrefs.drag || (review && none), click = inputPrefs.click || (review && none);
    set({ draggable: { enabled: drag }, selectable: { enabled: click }, drawable: { enabled: inputPrefs.draw } });
    if (!inputPrefs.draw) cg.clearDrawn?.();
    el.classList.toggle('vc-drag', drag);
  };
  cg.setReview = (on) => { review = !!on; cg.applyInputPrefs(); };
  cg.applyInputPrefs();
  boards.add(cg);
  new ResizeObserver(() => {
    if (!shown()) { park(); return; }
    unpark();
    cg.redrawAll();
  }).observe(el);
  return cg;
}
