// Typed move input shared by the trainers: SAN with forgiving case, LAN (e2e4), castling as 0-0.
// Settings → "Promote to a queen automatically": on, e8 means e8=Q; off (the default), a promotion
// typed without its piece is answered with needPiece (the square) so the trainer can ask for it.
export const notationPrefs = { autoQueen: false };
const SAN_RE = /^([KQRBN])?([a-h])?([1-8])?x?([a-h][1-8])(?:=?([QRBNqrbn]))?$/;
const LAN_RE = /^([a-h][1-8])x?([a-h][1-8])=?([qrbn])?$/;

export function normalise(raw) {
  let s = raw.trim().replace(/[!?+#\s]/g, '').replace(/[:×]/g, 'x');
  if (/^[0oO]-?[0oO]-?[0oO]$/.test(s)) return 'O-O-O';
  if (/^[0oO]-?[0oO]$/.test(s)) return 'O-O';
  return s.replace(/^([a-h][1-8])-([a-h][1-8])/i, '$1$2');
}

// Returns { syntax: bool, cands: legal moves the text could mean, needPiece?: square }.
export function interpret(ch, raw) {
  const s = normalise(raw);
  const legal = ch.moves({ verbose: true });
  if (s === 'O-O' || s === 'O-O-O') {
    const flag = s === 'O-O' ? 'k' : 'q';
    return { syntax: true, cands: legal.filter((m) => m.flags.includes(flag)) };
  }
  const lan = LAN_RE.exec(s.toLowerCase());
  if (lan) {
    return withPiece(true, legal.filter((m) => m.from === lan[1] && m.to === lan[2]
      && (!lan[3] || m.promotion === lan[3])), !lan[3]);
  }
  const tries = [s];
  if (/^[nrqkb]./.test(s)) tries.push(s[0].toUpperCase() + s.slice(1));
  let syntax = false;
  for (const t of tries) {
    const r = SAN_RE.exec(t);
    if (!r) continue;
    syntax = true;
    const piece = r[1] ? r[1].toLowerCase() : 'p';
    const c = legal.filter((m) => m.piece === piece && m.to === r[4]
      && (!r[2] || m.from[0] === r[2]) && (!r[3] || m.from[1] === r[3])
      && (!r[5] || m.promotion === r[5].toLowerCase()));
    if (c.length) return withPiece(syntax, c, !r[5]);
  }
  return { syntax, cands: [] };
}
function withPiece(syntax, c, noLetter) {
  if (!noLetter || !c.some((m) => m.promotion)) return { syntax, cands: c };
  if (notationPrefs.autoQueen) return { syntax, cands: c.filter((m) => !m.promotion || m.promotion === 'q') };
  return { syntax, cands: [], needPiece: c.find((m) => m.promotion).to };
}
export const sameMove = (a, b) => a.from === b.from && a.to === b.to && (a.promotion || '') === (b.promotion || '');

/** Can a pawn of the side to move promote by going from `from` to `to`? */
export const isPromotion = (ch, from, to) => ch.moves({ verbose: true }).some((m) => m.from === from && m.to === to && m.promotion);

/** A move given by its squares (dragged or clicked on the board): the legal move it stands for,
 *  or null. A promotion choice is ignored when the piece isn't a pawn, and the king moving onto
 *  its own rook castles (as on Lichess). */
export function resolveMove(ch, { from, to, promotion }) {
  const mine = ch.moves({ verbose: true }).filter((m) => m.from === from);
  let c = mine.filter((m) => m.to === to);
  if (!c.length) {
    const k = ch.get(from), r = ch.get(to);
    if (k && r && k.type === 'k' && r.type === 'r' && k.color === r.color && from[1] === to[1]) {
      c = mine.filter((m) => m.flags.includes(to[0] > from[0] ? 'k' : 'q'));
    }
  }
  return c.find((m) => !m.promotion) || c.find((m) => m.promotion === (promotion || 'q')) || null;
}
