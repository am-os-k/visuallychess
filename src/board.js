// Every chessboard in the app is made here (makeBoard instead of Chessground).
//
// Chessground draws arrows and circles in coordinates worked out from the board's size on screen.
// A board on a hidden tab (or the hidden board of "no board" mode) is 0×0, and a redraw there gives
// arrows with NaN coordinates: nothing visible goes wrong, but the browser logs errors. So while a
// board is hidden its arrows are set aside (kept, not drawn), and they come back as soon as the
// board is visible again. Callers use cg.setAutoShapes / cg.set exactly as before.
import { Chessground } from 'chessground';

export function makeBoard(el, config) {
  const cg = Chessground(el, config);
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
    set(c);
  };
  new ResizeObserver(() => {
    if (!shown()) { park(); return; }
    unpark();
    cg.redrawAll();
  }).observe(el);
  return cg;
}
