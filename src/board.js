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

let boardNo = 0;
export function makeBoard(el, config) {
  const cg = Chessground(el, noDots({ ...config, movable: { ...config.movable, showDests: false },
    draggable: { ...config.draggable, enabled: inputPrefs.drag }, selectable: { enabled: inputPrefs.click } }));
  const dr = () => cg.state.drawable;
  // An arrow's head is an SVG marker with id "arrowhead-<brush key>", and the id is looked up in the
  // whole page. With the same keys on every board, an arrow could take its head from another board's
  // marker, and when that board sits on a hidden tab the head isn't drawn (an endgame played before a
  // Maia game left Stockfish's arrows without heads). So each board gets its own brush keys.
  const no = ++boardNo;
  for (const b of Object.values(dr().brushes)) b.key = `${b.key}_${no}_`;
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
