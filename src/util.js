// Small helpers shared by the app's modules.
export const $ = (id) => document.getElementById(id);
/** Text made safe to put into HTML. */
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** Where each piece of the side to move can go (chess.js position → chessground's dests map). */
export function dests(c) {
  const d = new Map();
  for (const m of c.moves({ verbose: true })) { if (!d.has(m.from)) d.set(m.from, []); d.get(m.from).push(m.to); }
  return d;
}
/** Settings → "Hide ratings and high scores" is on (main.js puts the class on <html>; CSS hides
 *  everything marked .rt, and the modules leave ratings out of the texts they write). */
export const ratingsOff = () => document.documentElement.classList.contains('no-ratings');
