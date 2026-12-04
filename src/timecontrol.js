// Time controls for games against Maia, and how long Maia "thinks" on the clock.
export const TIME_CONTROLS = [
  ['1+0', 'Bullet'], ['2+1', 'Bullet'], ['3+0', 'Blitz'],
  ['3+2', 'Blitz'], ['5+0', 'Blitz'], ['5+3', 'Blitz'],
  ['10+0', 'Rapid'], ['10+5', 'Rapid'], ['15+10', 'Rapid'],
  ['30+0', 'Classical'], ['30+20', 'Classical'], ['untimed', 'Untimed'],
];
/** '3+2' → { ms: 180000, inc: 2000 }; 'untimed' → null. */
export function parseTc(tc) {
  const m = /^(\d+)\+(\d+)$/.exec(tc || '');
  return m ? { ms: Number(m[1]) * 60000, inc: Number(m[2]) * 1000 } : null;
}
export const tcName = (tc) => (tc && tc !== 'untimed' ? tc : 'Untimed');
/** Position of a time control from fastest (0) to slowest (1), for colours; untimed: null. */
export function tcSpeed(tc) {
  const i = TIME_CONTROLS.findIndex(([k]) => k === tc);
  return i < 0 || tc === 'untimed' ? null : i / (TIME_CONTROLS.length - 2);
}

/**
 * How long Maia waits before its move on the clock, in ms. Rules of thumb for now (a measured
 * version from Lichess clock data can replace this function later):
 *  - typical move: players use about 3/4 of their base time over ~40 moves, plus most of the increment;
 *  - the first moves go fast (known openings), the middlegame slower;
 *  - obvious moves (Maia's top choice ≥ 80%: recaptures, only moves) fast, unclear ones slow:
 *    × 0.4 up to × 2, from Maia's own probability for its most likely move (`top`);
 *  - a random spread (log-normal), and less when the clock runs low; never more than it has.
 * ply: moves played so far; leftMs: Maia's remaining time; computedMs: time already spent computing.
 */
export function maiaThinkMs({ tc, ply, leftMs, top = 0.5, computedMs = 0, rand = Math.random }) {
  const c = parseTc(tc);
  if (!c) return Math.max(0, 350 - computedMs);                 // untimed: just don't answer instantly
  const typical = (0.75 * c.ms) / 40 + 0.9 * c.inc;
  const move = Math.floor(ply / 2) + 1;
  const phase = move <= 4 ? 0.25 : move <= 10 ? 0.7 : move <= 30 ? 1.25 : 1;
  const difficulty = Math.max(0.4, Math.min(2, 0.4 + 2 * (1 - top)));
  const g = Math.sqrt(-2 * Math.log(rand() || 1e-9)) * Math.cos(2 * Math.PI * rand());   // standard normal
  let t = typical * phase * difficulty * Math.exp(0.45 * g);
  // time trouble: at most a share of what is left (plus the increment), less as the clock runs down
  const share = leftMs < 10000 ? 0.06 : leftMs < 30000 ? 0.08 : 0.12;
  t = Math.min(t, share * leftMs + 0.8 * c.inc);
  t = Math.max(t, Math.min(400, leftMs * 0.02));
  return Math.max(0, Math.min(t, leftMs - 200) - computedMs);
}
