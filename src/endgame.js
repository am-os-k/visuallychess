// Endgame trainer: convert winning endgames against near-perfect defence.
// Speed mode: on a clock. Blindfold mode: untimed; study the position, then the pieces disappear
// after your first move (only the last move stays highlighted) and you're told when the win slips.
// Positions come from your own bullet games you lost on time (or drew/lost) while ahead,
// technique drills (K+Q, K+R, two bishops, bishop+knight, Q vs R), and, for blindfold mode,
// the final positions of Lichess endgame puzzles: since December 2026 the endgame puzzles of the
// puzzle batches this device has downloaded, from any mode, played or not (the position is where the
// puzzle ended, so nothing is spoilt). Each batch has a small note with Stockfish's best reply and
// evaluation for its endgame puzzles (tools/endgame_notes.mjs), fetched when Endgames opens.
import { makeBoard } from './board.js';
import { Chess } from 'chess.js';
import { createAnalysis } from './analysis.js';
import { Engine, pawns, tbProbe, tbAvailable, pieceCount } from './engine.js';
import { fetchGames } from './openings.js';
import { interpret, resolveMove, isPromotion } from './notation.js';
import { blindInput } from './blindinput.js';
import { newId, maiaKey, MAIA_START } from './progress-model.js';
import { maia, clampElo, MAIA_MB, MAIA_MIN, MAIA_MAX, uciOf } from './maia.js';
import { FEATURES, featureOn } from './features.js';
import { $, esc, dests, ratingsOff } from './util.js';
import { played } from './counter.js';

const fmtClock = (ms) => {
  ms = Math.max(0, ms);
  const s = ms / 1000;
  if (s < 10) return s.toFixed(1);
  const m = Math.floor(s / 60), r = Math.floor(s % 60);
  return `${m}:${String(r).padStart(2, '0')}`;
};
const fmtEval = (p) => (Math.abs(p) >= 50 ? `#${p > 0 ? '' : '-'}${Math.round(100 - Math.abs(p))}` : `${p > 0 ? '+' : ''}${p.toFixed(1)}`);
const majorsMinors = (fen) => (fen.split(' ')[0].match(/[qrbnQRBN]/g) || []).length;

const TYPE_NAMES = { pawnEndgame: 'Pawn ending', rookEndgame: 'Rook ending', bishopEndgame: 'Bishop ending',
  knightEndgame: 'Knight ending', queenEndgame: 'Queen ending', queenRookEndgame: 'Queen and rook ending' };
// Blindfold games: Stockfish always thinks 1.2 s per move, as long as after a puzzle or game (Settings
// → Stockfish). No speed choice since December 2026; S.eg.speed is kept for the parked speed mode.
const BLIND_MS = 1200;
const WIN_AT = 0.8;            // pawns: at or above = still winning, at or below -WIN_AT = losing
const BEST_MS = 1500;          // search time for "Show best move"
const ARROW = 'paleBlue';      // the opponent's last move on the blind board (a quiet Lichess-style arrow)
// Difficulty presets for the puzzle endings: bands of Stockfish's advantage in pawns (December 2026).
// The kind of ending and the number of pieces are separate filters.
const LEVELS = {
  easy: { lo: 8, hi: null, mates: true },      // mop-up: a huge advantage or a forced mate
  medium: { lo: 4, hi: 8, mates: false },
  hard: { lo: 2, hi: 4, mates: false },        // a smaller edge: real technique needed
};
const LEVEL_NAMES = { easy: 'Easy', medium: 'Medium', hard: 'Hard', custom: 'Custom' };
const TYPE_FILTER_NAMES = { any: 'all endings', pawnEndgame: 'pawn endings', rookEndgame: 'rook endings', bishopEndgame: 'bishop endings',
  knightEndgame: 'knight endings', queenEndgame: 'queen endings', queenRookEndgame: 'queen and rook endings', other: 'mixed endings' };

const DRILLS = {
  // min: the engine must rate the position at least this well (pawns) for it to count as won
  KQK: { label: 'King + queen', pieces: ['K', 'Q'], def: ['k'], min: 5 },
  KRK: { label: 'King + rook', pieces: ['K', 'R'], def: ['k'], min: 4 },
  KBBK: { label: 'Two bishops', pieces: ['K', 'B', 'B'], def: ['k'], min: 2.5 },
  KBNK: { label: 'Bishop + knight', pieces: ['K', 'B', 'N'], def: ['k'], min: 2.5 },
  KQKR: { label: 'Queen vs rook', pieces: ['K', 'Q'], def: ['k', 'r'], min: 3 },
};

/** Fill in and update the Endgame settings (S.eg). Runs at start and again after settings come from
 *  a backup file, which may be older than some of them. True when something was moved to a new form. */
export function endgameSettings(S) {
  let moved = false;
  if (!S.eg || typeof S.eg !== 'object') S.eg = { clock: 'game', secs: 15, inc: 0, speed: 300, tb: false, drillSecs: 30 };   // tablebase is opt-in (sends positions to Lichess)
  S.eg.mode ||= 'speed';
  S.eg.blind ||= { ...LEVELS.easy, pieces: 0, type: 'any', level: 'easy', v: 2 };
  if (!S.eg.blind.level) {
    // Older settings: the old default (+2 to +6, any pieces) becomes "easy"; anything changed stays as is.
    const f = S.eg.blind;
    if (f.lo === 2 && f.hi === 6 && f.mates && !f.pieces) Object.assign(f, LEVELS.easy, { level: 'easy' });
    else f.level = 'custom';
  }
  if (!S.eg.blind.v) {
    // December 2026: Easy / Medium / Hard became advantage bands (+8 or mate, +4 to +8, +2 to +4)
    // without a piece limit of their own; a custom choice stays as it was.
    const f = S.eg.blind;
    if (LEVELS[f.level]) Object.assign(f, LEVELS[f.level], { pieces: 0 });
    f.v = 2;
    moved = true;
  }
  S.eg.info ??= false;               // position info (evaluation, source) while playing
  S.eg.opp ||= 'stockfish';          // or 'maia': human-like defence at a rating
  // December 2026: Stockfish is the default opponent (once for everyone), and the Lichess tablebase
  // defence is gone (Stockfish is strong enough; the app now contacts no other site).
  if (!S.eg.oppV) { S.eg.opp = 'stockfish'; S.eg.oppV = 1; }
  S.eg.tb = false;
  // Maia's rating: 'mine' = your rating against Maia in Games (untimed blindfold since December
  // 2026, when the clock and the board view were parked), or a fixed rating. Older choices ('auto',
  // 'high', 'low': your highest or lowest over several time controls) are now 'mine'.
  if (!S.eg.maiaElo || ['auto', 'high', 'low'].includes(S.eg.maiaElo)) S.eg.maiaElo = 'mine';
  return moved;
}

// The note of each puzzle file (build.mjs: { puzzle file: dist/puzzles/eg-<part>-<hash>.json }).
const EG_NOTES = typeof __EG_NOTES__ !== 'undefined' ? __EG_NOTES__ : {};
const EG_REFILL = 10;          // fewer positions you haven't played match your settings: fetch another batch
                               // (an endgame takes minutes, so a few in hand is plenty)
const ENDING_TAGS = ['pawnEndgame', 'rookEndgame', 'bishopEndgame', 'knightEndgame', 'queenEndgame', 'queenRookEndgame'];

export function initEndgames(ctx) {
  // ctx: { settings, save(), progress, saveProgress(), boardLook(el), fetchKept(url), installed(),
  //        puzzles: { list(), files(), some(), more() } (main.js: the downloaded puzzle batches) }
  const S = ctx.settings;
  if (endgameSettings(S)) ctx.save();
  // With speed endgames parked (src/features.js) every game is blindfold; the stored choice is kept.
  const egMode = () => (FEATURES.speedEndgames ? S.eg.mode : 'blind');
  const ownGames = featureOn('speedEndgames gameImport');   // "From your bullet games"
  function myMaiaRating() {
    const k = maiaKey(FEATURES.maiaBoard ? S.pl?.view || 'blind' : 'blind', FEATURES.maiaClock ? S.pl?.tc || 'untimed' : 'untimed');
    const r = ctx.progress.maia?.[k]?.r;
    return Number.isFinite(r) ? r : MAIA_START.r;
  }
  const maiaEloFor = (v) => (v === 'mine' ? clampElo(myMaiaRating()) : Number(v));
  const maiaEloNow = () => maiaEloFor(S.eg.maiaElo);
  let EGP = null;         // winning endings: the endgame puzzles of the downloaded batches with a note
  let egSync = null, egMore = null, egListed = -1;
  const noted = new Set();    // puzzle files whose note is in
  const notes = new Map();    // puzzle id → [id, reply, cp, mate, pieces]
  const engine = new Engine();
  let cg = null;
  let an = null;          // looking back after the game (analysis.js)
  let anK = null;         // move shown by it, marked in the move list
  let g = null;           // current training game
  let bi = null;          // mouse/touch moves in blindfold games (blindinput.js)
  let tick = null;
  let visible = false;
  let autoStart = null;   // the first position, set up when the section opens

  // ------------------------------------------------------------- board ---
  function ensureBoard() {
    if (cg) return;
    cg = makeBoard($('eg-board'), {
      animation: { enabled: true, duration: 120 },
      movable: { free: false, showDests: false, events: { after: onUserMove } },
      premovable: { enabled: true, showDests: false },
      draggable: { enabled: true, showGhost: true },
      highlight: { lastMove: true, check: true },
      drawable: { enabled: true },
    });
    ctx.boardLook($('eg-board'));
    // Blindfold games: moves on the board go through blindinput.js (no feedback about the position).
    bi = blindInput(cg, $('eg-board'), { active: () => !!(g && g.blind && !g.done && !an?.active), color: () => g.color,
      promotes: (from, to) => isPromotion(g.ch, from, to), onMove: boardMove });
    an = createAnalysis({ cg, box: $('eg-an'), settings: S, save: ctx.save, nav: true, keys: true,
      onView: ({ k }) => { anK = k; renderMoves(); } });
  }
  const hiddenNow = () => !!(g && g.blind && g.hidden && !g.peeking && !g.done);
  // Arrows on the board: the opponent's last move (blindfold, if switched on) and a "Show best move" hint.
  function shapes() {
    const out = [];
    if (g && g.blind && S.oppArrow !== false) {
      const h = g.ch.history({ verbose: true }), last = h[h.length - 1];
      if (last && last.color !== g.color[0]) out.push({ orig: last.from, dest: last.to, brush: ARROW });
      else if (!last && g.pos.lastMove && g.ch.turn() === g.color[0]) out.push({ orig: g.pos.lastMove[0], dest: g.pos.lastMove[1], brush: ARROW });
    }
    if (g?.hint) out.push(g.hint);
    return out;
  }
  function syncBoard(lastMove) {
    if (an?.active) return;                  // after the game the analysis board is in charge
    const c = g.ch, turn = c.turn() === 'w' ? 'white' : 'black';
    const hide = hiddenNow();
    $('eg-board').classList.toggle('blind', hide);
    // Blindfold: no pieces, no check square: only the last move's squares. Its moves are taken by
    // blindinput.js, so chessground moves nothing there.
    cg.set({ fen: c.fen(), turnColor: turn, lastMove,
      check: c.inCheck() && !hide ? turn : false,
      movable: { color: g.done || g.blind ? undefined : g.color, dests: g.done || g.blind || turn !== g.color ? new Map() : dests(c) } });
    cg.setAutoShapes(shapes());
  }

  // ------------------------------------------------------------- clock ---
  function startClock() { g.turnStart = performance.now(); }
  function stopClock() {
    if (g.turnStart == null) return;
    const used = performance.now() - g.turnStart;
    g.turnStart = null;
    g.used += used;
    if (g.timed) g.left -= used;
  }
  function leftNow() {
    const running = g.turnStart != null ? performance.now() - g.turnStart : 0;
    return g.timed ? g.left - running : g.used + running;
  }
  function renderClock() {
    if (!g) { $('eg-clock-me').textContent = ''; return; }
    const v = leftNow();
    const el = $('eg-clock-me');
    el.textContent = fmtClock(v);
    el.classList.toggle('running', g.turnStart != null);
    el.classList.toggle('low', g.timed && v < 5000);
    if (g.timed && v <= 0 && !g.done) { stopClock(); g.left = 0; finish(false, 'Out of time'); }
  }

  // -------------------------------------------------------------- play ---
  async function startGame(pos, { quiet = false } = {}) {
    ensureBoard();
    an.close(); anK = null;
    bi.cancel();
    if (g && !g.done) g.done = true;
    const ch = new Chess(pos.fen);
    const blind = egMode() === 'blind';
    const timed = !blind && S.eg.clock !== 'none';
    const startMs = pos.drill ? S.eg.drillSecs * 1000
      : S.eg.clock === 'game' && pos.myClock != null ? pos.myClock * 10 : S.eg.secs * 1000;
    const inc = pos.drill ? 0 : S.eg.clock === 'game' && pos.inc != null ? pos.inc : S.eg.inc;
    g = { pos, ch, color: pos.color, timed, left: startMs, inc: inc * 1000, used: 0, turnStart: null,
      moves: 0, done: false, thinking: false, optimal: null,
      blind, hidden: false, peeking: false, peeks: 0, alert: false, slips: [], san: [],
      status: (pos.eval != null && verdict(null, pos.eval)) || 'win',
      startTurn: ch.turn(), startFull: Number(pos.fen.split(' ')[5]) || 1,
      opp: S.eg.opp, maiaElo: maiaEloNow(),
      undo: [], takebacks: 0, hints: 0, bad: 0, record: null, won: false, endReason: null };
    hidePop();
    cg.set({ orientation: pos.color });
    cg.setAutoShapes([]);
    cg.cancelPremove();
    syncBoard(pos.lastMove);
    engine.newGame();
    $('eg-result').textContent = '';
    $('eg-result').className = 'feedback';
    $('eg-note').textContent = ''; $('eg-move').value = '';
    renderOppName();
    renderPlayInfo();
    renderMoves();
    renderClock();
    clearInterval(tick);
    tick = setInterval(renderClock, 100);
    // Fastest possible mate, when the tablebase knows it.
    if (S.eg.tb && pieceCount(pos.fen) <= 7) {
      tbProbe(pos.fen).then((tb) => {
        if (!tb || g?.pos !== pos) return;
        const dtm = tb.dtm ?? (tb.moves?.[0]?.dtm != null ? -tb.moves[0].dtm + Math.sign(-tb.moves[0].dtm) : null);
        if (dtm != null && tb.category === 'win') { g.optimal = Math.ceil(Math.abs(dtm) / 2); renderPlayInfo(); }
      });
    }
    // the board into view: on phones it is above the options, on a big screen only if scrolled away
    if (!quiet && (window.innerWidth < 900 || $('eg-col').getBoundingClientRect().top < 0)) $('eg-col').scrollIntoView({ behavior: 'smooth', block: 'start' });
    if ((ch.turn() === 'w' ? 'white' : 'black') !== g.color) engineMove();
    else startClock();
  }

  function onUserMove(from, to) { playUser({ from, to, promotion: 'q' }); }
  // An illegal or impossible move (typed, or on the board: no piece of yours there, or it can't go
  // there) is counted and named in the result; nothing is played.
  function illegal(text) {
    g.bad++;
    $('eg-note').textContent = `${text} (illegal moves: ${g.bad})`;
    $('eg-move').select?.();
  }
  // Blindfold, moved on the board (a move while the opponent thinks is ignored).
  function boardMove(mv) {
    if (!g || g.done || g.thinking || (g.ch.turn() === 'w' ? 'white' : 'black') !== g.color) return;
    const m = resolveMove(g.ch, mv);
    if (m) playUser({ from: m.from, to: m.to, promotion: m.promotion });
    else illegal(`${mv.from}–${mv.to} isn't possible.`);
  }
  function playUser(mv) {
    if (!g || g.done) return false;
    stopClock();
    let m;
    try { m = g.ch.move(mv); } catch { syncBoard(cg.state.lastMove); startClock(); return false; }
    g.undo[g.san.length] = { status: g.status, slips: g.slips.length };   // for "Retry move"
    g.hint = null;
    g.moves++;
    if (g.timed) g.left += g.inc;
    if (g.blind) g.hidden = true;              // the first move hides the pieces
    g.san.push({ san: m.san, cls: g.blind && g.peeking ? 'peeked' : '' });
    g.peeking = false;                         // "Show pieces" lasts until your next move
    clearAlert();
    $('eg-note').textContent = '';
    syncBoard([m.from, m.to]);
    renderMoves();
    renderPlayInfo();
    if (checkEnd()) return true;
    engineMove();
    return true;
  }
  function typedMove(text) {
    const note = (t) => { $('eg-note').textContent = t; $('eg-move').select(); };
    if (g && !text.trim() && !$('eg-pop').hidden) { $('eg-pop-actions').querySelector('button')?.click(); return; }
    if (!g || g.done || !text.trim()) return;
    if (g.thinking || (g.ch.turn() === 'w' ? 'white' : 'black') !== g.color) { note('Wait for Stockfish to move.'); return; }
    const { syntax, cands, needPiece } = interpret(g.ch, text);
    if (!syntax) { note('Write moves like Kd4, Rxe5, e8=Q or O-O.'); return; }
    if (needPiece) { note(`Which piece? Add it: ${needPiece}=Q, =N, =R or =B.`); return; }
    if (!cands.length) { illegal(`${text.trim()} isn't legal here.`); return; }
    if (cands.length > 1) { note(`${text.trim()} could be ${cands.map((m) => m.san).join(' or ')}.`); return; }
    $('eg-move').value = '';
    playUser({ from: cands[0].from, to: cands[0].to, promotion: cands[0].promotion });
  }

  async function engineMove() {
    g.thinking = true;
    const my = g;
    const fen = g.ch.fen();
    let uci = null, tbCat = null, ev = null;
    const ms = g.blind ? BLIND_MS : S.eg.speed;
    if (g.opp === 'maia') {
      // Maia picks the move like a player of that rating would; in blindfold games Stockfish
      // still searches the same position to judge your last move.
      try {
        const hist = g.ch.history({ verbose: true }).map(uciOf);
        const note = $('eg-note');
        const [pk, judge] = await Promise.all([
          maia.load((l, t) => { note.textContent = `Downloading Maia… ${Math.round((100 * l) / t)}%`; })
            .then(() => { if (note.textContent.startsWith('Downloading Maia')) note.textContent = ''; return maia.pick({ fen, baseFen: g.pos.fen, history: hist, elo: g.maiaElo }); }),
          g.blind ? engine.search(fen, `movetime ${ms}`) : Promise.resolve(null),
        ]);
        uci = pk.uci;
        if (judge?.score) ev = -pawns(judge.score);
      } catch (e) {
        $('eg-note').textContent = `Maia couldn't move (${e.message}); Stockfish takes over.`;
        g.opp = 'stockfish';
        renderOppName();
      }
    }
    if (!uci && S.eg.tb && tbAvailable() && pieceCount(fen) <= 7) {
      const tb = await tbProbe(fen);
      if (tb && tb.moves && tb.moves.length) { uci = tb.moves[0].uci; tbCat = tb.category; }
    }
    if (!uci) {
      // the first time Stockfish downloads (1.8 MB, then it is kept): say so if it takes a moment
      const note = $('eg-note'), LOADING = 'Loading Stockfish…';
      const slow = engine.loaded ? 0 : setTimeout(() => { if (!note.textContent) note.textContent = LOADING; }, 400);
      try { const r = await engine.search(fen, `movetime ${ms}`); uci = r.best; ev = r.score ? -pawns(r.score) : null; }
      catch (e) { $('eg-result').textContent = `Stockfish couldn't start: ${e.message}.`; return; }
      finally { clearTimeout(slow); if (note.textContent === LOADING) note.textContent = ''; }
    }
    if (my !== g || g.done) return;
    const m = g.ch.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined });
    g.thinking = false;
    g.san.push({ san: m.san, cls: '' });
    syncBoard([m.from, m.to]);
    renderMoves();
    if (checkEnd()) return;
    if (g.blind) assess(tbCat, ev);
    if (visible) startClock(); else g.pausedAt = Date.now();   // don't run the clock while you're on another tab
    cg.playPremove();
  }

  function checkEnd() {
    const c = g.ch;
    if (c.isCheckmate()) {
      const loserWhite = c.turn() === 'w';
      finish((loserWhite ? 'black' : 'white') === g.color, (loserWhite ? 'black' : 'white') === g.color ? 'Checkmate!' : 'You were mated');
      return true;
    }
    if (c.isStalemate()) { finish(false, 'Stalemate'); return true; }
    if (c.isInsufficientMaterial()) { finish(false, 'Draw: insufficient material'); return true; }
    if (c.isThreefoldRepetition()) { finish(false, 'Draw by repetition'); return true; }
    if (c.isDraw()) { finish(false, 'Draw (50-move rule)'); return true; }
    return false;
  }

  function finish(ok, reason) {
    stopClock();
    g.done = true;
    bi?.cancel();
    clearInterval(tick); renderClock();
    syncBoard(cg.state.lastMove);
    cg.cancelPremove();
    g.alert = false;
    const usedS = (g.used / 1000).toFixed(1);
    const res = $('eg-result');
    const mv = `${g.moves} move${g.moves === 1 ? '' : 's'}`;
    let detail;           // the popup's text; the side panel puts the reason in front
    if (g.blind) {
      const peeks = g.peeks ? `${g.peeks} peek${g.peeks === 1 ? '' : 's'}` : 'no peeking';
      const bad = g.bad ? `${g.bad} illegal move${g.bad === 1 ? '' : 's'}` : 'no illegal moves';
      detail = ok ? `Converted blindfold in ${mv}, ${peeks}, ${bad}.` : `${mv[0].toUpperCase()}${mv.slice(1)}, ${peeks}, ${bad}.`;
      if (ok && g.slips.length) detail += ` The win slipped at ${g.slips[0].label}, but you got it back.`;
      else if (!ok && g.slips.length) detail += ` The win slipped at ${g.slips[0].label}.`;
    } else {
      detail = ok ? `Converted in ${mv}, ${usedS} s used.` : `${mv[0].toUpperCase()}${mv.slice(1)}, ${usedS} s used.`;
    }
    if (ok && g.optimal) detail += ` Fastest possible: mate in ${g.optimal}.`;
    const help = [g.takebacks && `${g.takebacks} retried move${g.takebacks === 1 ? '' : 's'}`, g.hints && `${g.hints} best move${g.hints === 1 ? '' : 's'} shown`].filter(Boolean);
    if (help.length) detail += ` (${help.join(', ')})`;
    const text = ok ? `${reason} ${detail}` : `${reason}. ${detail}`;
    res.textContent = text;
    res.className = 'feedback ' + (ok ? 'good' : 'bad');
    g.won = ok; g.endReason = reason;
    ctx.progress.endgames ||= [];
    const now = Date.now();
    g.record = { u: newId(now), key: g.pos.key, mode: g.blind ? 'blind' : 'speed', ok, reason, t: now, used: Math.round(g.used),
      moves: g.moves, optimal: g.optimal, ...(g.blind ? { peeks: g.peeks, slips: g.slips.length, bad: g.bad } : {}),
      ...(g.takebacks ? { takebacks: g.takebacks } : {}), ...(g.hints ? { hints: g.hints } : {}) };
    ctx.progress.endgames.push(g.record);
    ctx.saveProgress();
    played('endgame', g.pos.rating, ok);
    renderPlayInfo();
    renderMoves();
    renderList();
    renderBlindMsg();
    const title = ok ? (reason === 'Checkmate!' ? 'Checkmate — converted!' : reason) : reason;
    showPop(title, detail, ok ? 'good' : 'bad', ok ? ['next', 'reset'] : ['takeback', 'best', 'reset', 'next']);
    // look back: step through the game, try other moves, Stockfish on request
    const hist = g.ch.history({ verbose: true });
    an.open({ startFen: hist.length ? hist[0].before : g.ch.fen(), sans: hist.map((m) => m.san), orientation: g.color });
  }

  // --------------------------------------------- result popup on the board ---
  // Shown when the win slips or the game ends, so it can't be missed below the fold.
  const ACTS = { takeback: 'Retry move', best: 'Show best move', continue: 'Continue', reset: 'Reset position', next: 'Next position' };
  function showPop(title, text, cls, acts) {
    acts = acts.filter((a) => (a === 'takeback' || a === 'best' ? canTakeBack() : true));
    $('eg-pop-title').textContent = title;
    $('eg-pop-text').textContent = text;
    $('eg-pop-card').className = 'pop-card ' + cls;
    $('eg-pop-actions').innerHTML = acts.map((a, i) => `<button type="button" data-act="${a}"${i === 0 ? ' class="primary"' : ''}>${ACTS[a]}</button>`).join('');
    $('eg-pop').hidden = false;
    // Keep the cursor in the move box while the game goes on (typing a move = continue, Enter on an
    // empty box = the first button); otherwise focus the first button.
    const first = $('eg-pop-actions').querySelector('button');
    const typing = document.activeElement?.id === 'eg-move' && !$('eg-move-form').hidden;
    if (first && !typing) first.focus({ preventScroll: true });
  }
  function hidePop() { const p = $('eg-pop'); if (p) p.hidden = true; }
  function popAction(a) {
    if (!g) return;
    if (a === 'takeback') takeBack();
    else if (a === 'best') showBest();
    else if (a === 'continue') clearAlert();
    else if (a === 'reset') startGame(g.pos);
    else if (a === 'next') $('eg-next').click();
  }

  // ------------------------------------------------- retry move / best move ---
  const userChar = () => g.color[0];
  const moverOf = (k) => ((k % 2 === 0) === (g.startTurn === 'w') ? 'w' : 'b');
  function lastUserIdx() { for (let k = g.san.length - 1; k >= 0; k--) if (moverOf(k) === userChar()) return k; return -1; }
  // Untimed games only; not after a win, giving up or flagging, and not while the opponent thinks.
  function canTakeBack() {
    if (!g || g.timed || g.thinking || lastUserIdx() < 0) return false;
    if (g.done && (g.won || g.endReason === 'Gave up' || g.endReason === 'Out of time')) return false;
    return true;
  }
  function takeBack() {
    if (!canTakeBack()) return false;
    an.close(); anK = null;
    const k = lastUserIdx();
    while (g.san.length > k) { g.ch.undo(); g.san.pop(); }
    const snap = g.undo[k] || { status: 'win', slips: 0 };
    g.status = snap.status;
    g.slips.length = Math.min(g.slips.length, snap.slips);
    g.moves = Math.max(0, g.moves - 1);
    g.takebacks++;
    if (g.done) {
      // the game goes on: the result recorded a moment ago no longer stands
      // by id (the list may have been replaced by a merge); the id is kept in `del` so a copy
      // of the result elsewhere (another tab, a backup) is removed too when merged
      const list = ctx.progress.endgames || [];
      let i = list.length - 1;
      while (i >= 0 && list[i].u !== g.record.u) i--;
      if (i >= 0) list.splice(i, 1);
      (ctx.progress.del ||= []).push(g.record.u);
      ctx.saveProgress();
      g.done = false; g.record = null; g.won = false; g.endReason = null;
      clearInterval(tick); tick = setInterval(renderClock, 100);
      renderList(); renderBlindMsg();
    }
    g.alert = false;
    g.hint = null;
    hidePop();
    cg.cancelPremove();
    $('eg-result').textContent = ''; $('eg-result').className = 'feedback';
    const last = g.ch.history({ verbose: true }).pop();
    syncBoard(last ? [last.from, last.to] : g.pos.lastMove);
    renderMoves();
    renderPlayInfo();
    $('eg-note').textContent = `Move taken back: ${g.ch.turn() === 'w' ? 'White' : 'Black'} to move. Try another move.`;
    startClock();
    return true;
  }
  async function showBest() {
    if (!takeBack()) return;
    g.hints++;
    const my = g, fen = g.ch.fen();
    $('eg-note').textContent = 'Looking for the best move…';
    let uci = null, how = '';
    try {
      if (S.eg.tb && tbAvailable() && pieceCount(fen) <= 7) {
        const tb = await tbProbe(fen);
        if (tb?.moves?.length) { uci = tb.moves[0].uci; how = 'tablebase'; }
      }
      if (!uci) {
        const r = await engine.search(fen, `movetime ${BEST_MS}`);
        uci = r.best; how = r.score ? `Stockfish ${fmtEval(pawns(r.score))}` : 'Stockfish';
      }
    } catch (e) { if (my === g) $('eg-note').textContent = `Couldn't find it: ${e.message}`; return; }
    if (my !== g || g.done || g.ch.fen() !== fen || !uci) return;
    const m = new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined });
    g.hint = { orig: m.from, dest: m.to, brush: 'green' };
    cg.setAutoShapes(shapes());
    $('eg-note').textContent = `Best here: ${m.san} (${how}). Play it, or try your own idea.`;
  }

  // ---------------------------------------------------- blindfold judge ---
  // The result of your move, from Stockfish's search for its reply (or the tablebase).
  function verdict(tbCat, ev) {
    if (tbCat) {
      if (/^(win|syzygy-win|maybe-win)$/.test(tbCat)) return 'loss';      // categories are for the side to move (Stockfish)
      if (/^(loss|syzygy-loss|maybe-loss)$/.test(tbCat)) return 'win';
      if (/^(draw|cursed-win|blessed-loss)$/.test(tbCat)) return 'draw';
      return null;
    }
    if (ev == null) return null;
    return ev >= WIN_AT ? 'win' : ev <= -WIN_AT ? 'loss' : 'draw';
  }
  function assess(tbCat, ev) {
    const v = verdict(tbCat, ev);
    if (!v || v === g.status) return;
    const prev = g.status;
    g.status = v;
    const k = g.san.length - 2;                 // your move that led here
    const label = k >= 0 ? moveLabel(k) : 'the start';
    const how = tbCat ? 'tablebase' : `Stockfish ${fmtEval(ev)}`;
    if (v === 'win') { hidePop(); showAlert(`Winning again after ${label} (${how}).`, 'good', false); return; }
    if (k >= 0) g.san[k].cls = 'slip';
    if (prev === 'win') g.slips.push({ k, label, to: v });
    renderMoves();
    // Stockfish's number is an estimate (a draw isn't proven unless the tablebase says so).
    const why = v === 'draw'
      ? (tbCat ? `After ${label} the tablebase says it's a draw.` : `After ${label} Stockfish only gives ${fmtEval(ev)}: probably a draw.`)
      : (tbCat ? `After ${label} the tablebase says you're losing.` : `After ${label} Stockfish gives ${fmtEval(ev)} (from your side).`);
    showAlert(v === 'draw' ? `The win slipped: ${why}` : `Now losing: ${why}`, 'bad', true);
    showPop(v === 'draw' ? 'The win slipped' : 'Now you’re losing', why, 'bad', ['takeback', 'best', 'continue', 'reset', 'next']);
  }
  function moveLabel(k) {
    const ply = (g.startTurn === 'w' ? 0 : 1) + k;
    return `${g.startFull + Math.floor(ply / 2)}${ply % 2 === 0 ? '.' : '...'} ${g.san[k].san}`;
  }
  function showAlert(text, cls, choice) {
    const res = $('eg-result');
    res.textContent = choice ? `${text} Continue, retry or try the next one.` : text;
    res.className = 'feedback ' + cls;
    g.alert = choice;
    renderPlayInfo();
  }
  function clearAlert() {
    hidePop();
    if (!g) return;
    $('eg-result').textContent = ''; $('eg-result').className = 'feedback';
    if (g.alert) { g.alert = false; renderPlayInfo(); }
  }
  function renderMoves() {
    const el = $('eg-moves');
    // the input says which side you play; no list (no lone "49. …") until a move is made
    if (g) $('eg-move').placeholder = `${g.color === 'white' ? 'White' : 'Black'} to move, e.g. Kd4`;
    if (!g || !g.san.length) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    let n = g.startFull, i = 0, html = '';
    const look = an?.active;
    const cell = (k) => (k < g.san.length ? `<span class="m ${g.san[k].cls}${look ? ' click' : ''}${look && anK === k + 1 ? ' cur' : ''}" data-p="${k + 1}">${esc(g.san[k].san)}</span>` : '<span></span>');
    if (g.startTurn === 'b') { html += `<li><span class="n">${n}.</span><span class="m pre">…</span>${cell(0)}</li>`; i = 1; n++; }
    for (; i < g.san.length; i += 2, n++) html += `<li><span class="n">${n}.</span>${cell(i)}${cell(i + 1)}</li>`;
    el.innerHTML = html;
    const curEl = look && el.querySelector('.cur');
    if (curEl) { if (curEl.offsetTop < el.scrollTop || curEl.offsetTop > el.scrollTop + el.clientHeight - 30) el.scrollTop = curEl.offsetTop - el.clientHeight / 2; }
    else if (!look) el.scrollTop = el.scrollHeight;
  }

  // ------------------------------------------ endings from Lichess puzzles ---
  /** The notes of every downloaded batch (at first the smallest batch, if none is in yet), and the
   *  positions they give. */
  function loadPositions() {
    // nothing new since the last time (no batch came in): the same positions, at once
    if (EGP && ctx.puzzles.list().length === egListed && !ctx.puzzles.files().some((f) => EG_NOTES[f] && !noted.has(f))) return Promise.resolve(EGP);
    egSync ||= (async () => {
      if (!EGP || !ctx.puzzles.list().length) await ctx.puzzles.some();   // the first time: every kind of batch at hand
      const todo = ctx.puzzles.files().filter((f) => EG_NOTES[f] && !noted.has(f));
      const got = await Promise.all(todo.map((f) => ctx.fetchKept(`puzzles/${EG_NOTES[f]}`).then((d) => [f, d])));
      for (const [f, d] of got) { noted.add(f); for (const r of d.rows) notes.set(r[0], r); }
      const list = ctx.puzzles.list();
      if (!EGP || got.length || list.length !== egListed) {
        egListed = list.length;
        EGP = [];
        for (const p of list) {
          const n = notes.get(p.id);
          if (n) EGP.push({ id: p.id, rating: p.rating, type: ENDING_TAGS.find((t) => p.themes.includes(t)) || 'other',
            last: n[1], cp: n[2], mate: n[3], pieces: n[4], puzzle: p });
        }
      }
      return EGP;
    })().finally(() => { egSync = null; });
    return egSync;
  }
  /** Another puzzle batch and its note; resolves with how many positions came in (0: no batch left). */
  function morePositions() {
    egMore ||= (async () => {
      const before = (await loadPositions()).length;
      if (!(await ctx.puzzles.more())) return 0;
      return (await loadPositions()).length - before;
    })().finally(() => { egMore = null; });
    return egMore;
  }
  const egLeft = () => ctx.puzzles.left();
  /** When you last played each position (its key: pz:<puzzle id>). */
  function playedAt() {
    const m = new Map();
    for (const a of ctx.progress.endgames || []) if (a.key) m.set(a.key, Math.max(m.get(a.key) || 0, a.t || 0));
    return m;
  }
  function blindPool() {
    const f = S.eg.blind;
    return (EGP || []).filter((p) => (p.mate != null ? f.mates && p.mate > 0 : p.cp >= f.lo * 100 && (f.hi == null || p.cp <= f.hi * 100))
      && (f.type === 'any' || p.type === f.type)
      && (!f.pieces || p.pieces <= f.pieces));
  }
  /** The position to play: the puzzle's start, its hidden moves and solution, then the defender's reply
   *  (null if a move doesn't fit, which shouldn't happen). */
  function puzzlePos(p) {
    let fen;
    try {
      const ch = new Chess(p.puzzle.fen);
      for (const san of `${p.puzzle.hs} ${p.puzzle.ss}`.split(' ')) if (san) ch.move(san);
      ch.move({ from: p.last.slice(0, 2), to: p.last.slice(2, 4), promotion: p.last[4] });
      fen = ch.fen();
    } catch { return null; }
    return { key: `pz:${p.id}`, src: 'puzzle', fen, color: fen.split(' ')[1] === 'w' ? 'white' : 'black',
      lastMove: [p.last.slice(0, 2), p.last.slice(2, 4)], eval: p.mate != null ? 100 - p.mate : p.cp / 100,
      id: p.id, rating: p.rating, typeName: TYPE_NAMES[p.type] || 'Mixed ending', pieces: p.pieces };
  }
  let egReq = 0;   // the latest request for a position: an earlier one still loading gives way to it
  async function startPuzzleEnding(opts = {}) {
    const msg = $('eb-msg'), my = ++egReq;
    try { await loadPositions(); } catch (e) { msg.textContent = `Couldn't load the positions: ${e.message}`; showNoGame(`Couldn't load the positions: ${e.message}`); return; }
    if (my !== egReq) return;
    // positions you haven't played first; running low on them fetches another puzzle batch (waited for
    // only when none are left), and once every batch is in and played, the ones played longest ago come back
    const played = playedAt();
    const freshOf = (arr) => arr.filter((p) => !played.has(`pz:${p.id}`) && p.id !== g?.pos.id);
    let pool = blindPool(), fresh = freshOf(pool);
    if (!fresh.length && egLeft()) {
      msg.textContent = 'Loading more positions…';
      try { while (!fresh.length && egLeft()) { await morePositions(); pool = blindPool(); fresh = freshOf(pool); } } catch { /* offline: play what is here */ }
      if (my !== egReq) return;
    }
    if (!pool.length) {
      msg.textContent = 'No positions match; widen the advantage range or the kind of ending.';
      if (!g) showNoGame('No positions match your endgame settings.');
      return;
    }
    if (fresh.length < EG_REFILL && egLeft()) morePositions().then(renderBlindMsg, () => {});
    let from = fresh;
    if (!from.length) {
      const old = pool.filter((p) => p.id !== g?.pos.id || pool.length === 1).sort((a, b) => (played.get(`pz:${a.id}`) || 0) - (played.get(`pz:${b.id}`) || 0));
      from = old.slice(0, Math.max(1, Math.ceil(old.length / 4)));
    }
    let pos = null;
    for (let i = 0; i < 5 && !pos; i++) pos = puzzlePos(from[Math.floor(Math.random() * from.length)]);
    if (!pos) { msg.textContent = 'Couldn\'t set up a position; try again.'; return; }
    await startGame(pos, opts);
    renderBlindMsg();
  }
  // A position that hasn't been touched yet follows changed settings at once (like a fresh puzzle).
  const untouched = () => !!(g && !g.done && !g.thinking && g.san.length === 0);
  function settingsChanged() {
    if (untouched() && g.pos.src === 'puzzle') startPuzzleEnding({ quiet: true });
    else renderHead();
  }
  function showNoGame(text) {
    $('eg-info').innerHTML = `<p class="muted">${esc(text)} <button type="button" class="link" data-eg-tune>Endgame settings</button></p>`;
  }
  function renderBlindMsg() {
    if (!EGP) return;
    const n = blindPool().length, num = `${n.toLocaleString()} position${n === 1 ? '' : 's'}`;
    const done = (ctx.progress.endgames || []).filter((a) => a.mode === 'blind');
    const won = done.filter((a) => a.ok).length;
    $('eb-msg').textContent = `${num} match${egLeft() ? ' in the puzzles downloaded so far (more come with further puzzle batches)' : ''}.`
      + (done.length ? ` Blindfold so far: ${won} of ${done.length} converted.` : '');
    $('ss-count-endgames').textContent = `· ${num}`;
  }
  // The line at the top of the panel: what you're training.
  function renderHead() {
    const f = S.eg.blind, p = g?.pos;
    $('eg-head').textContent = p?.drill ? `Drill: ${DRILLS[p.drill].label}`
      : p && p.src !== 'puzzle' ? 'Your game'
      : `${LEVEL_NAMES[f.level] || 'Custom'} · ${p ? p.typeName.toLowerCase() : TYPE_FILTER_NAMES[f.type] || 'all endings'}`;
  }
  // The name above the board: who you're playing.
  function renderOppName() {
    const opp = g ? g.opp : S.eg.opp;
    // with ratings hidden (Settings): no number, as Maia often plays at your rating
    $('eg-opp-name').textContent = opp === 'maia' ? (ratingsOff() ? 'Maia' : `Maia ${g ? g.maiaElo : maiaEloNow()}`) : 'Stockfish';
  }
  function renderMode() {
    renderOptions();     // the Stockfish speeds on offer depend on the mode
    const blind = egMode() === 'blind';
    for (const b of $('eg-mode').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === egMode()));
    $('eg-blindbox').hidden = !blind;
    for (const el of document.querySelectorAll('.eg-speed-only')) el.hidden = blind;
    for (const el of document.querySelectorAll('.eg-blind-only')) el.hidden = !blind;
    const f = S.eg.blind;
    $('eb-level').value = f.level || 'custom';
    $('eb-custom').hidden = (f.level || 'custom') !== 'custom';
    $('eb-lo').value = f.lo; $('eb-hi').value = f.hi ?? ''; $('eb-mates').checked = f.mates;
    $('eb-arrow').checked = S.oppArrow !== false;
    $('eb-info').checked = !!S.eg.info;
    $('eb-type').value = f.type; $('eb-pieces').value = String(f.pieces);
    if (blind) loadPositions().then(renderBlindMsg, (e) => { $('eb-msg').textContent = `Couldn't load the positions: ${e.message}`; });
    if (!g) renderPlayInfo();
  }

  function renderPlayInfo() {
    const box = $('eg-info');
    renderHead();
    if (!g) {
      if (!box.querySelector('[data-eg-tune]')) box.innerHTML = egMode() === 'blind' ? '' : `<p class="muted">Pick a position in the Endgame settings: ${ownGames ? 'one of your own games or ' : ''}a technique drill.</p>`;
      $('eg-actions').hidden = true; $('eg-move-form').hidden = true; return;
    }
    const p = g.pos;
    const side = g.color === 'white' ? 'White' : 'Black';
    const what = p.drill ? esc(DRILLS[p.drill].label) : p.src === 'puzzle' ? esc(p.typeName) : 'Your game';
    let html = `<div class="status">${g.blind ? 'Blindfold · ' : ''}${what}: mate with ${side}</div>`;
    if (p.src === 'puzzle') {
      html += `<dl><dt>Position</dt><dd>${fmtEval(p.eval)} for you · ${p.pieces} pieces</dd>
        <dt>From</dt><dd><a href="https://lichess.org/training/${esc(p.id)}" target="_blank" rel="noopener noreferrer">Lichess puzzle ${esc(p.id)}</a>${ratingsOff() ? '' : ` (rated ${p.rating})`}, after its last move and the best reply</dd></dl>`;
    } else if (!p.drill) {
      html += `<dl><dt>Game</dt><dd><a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">vs ${esc(p.opponent)}</a> · ${new Date(p.date).toLocaleDateString()}</dd>
        <dt>Then</dt><dd>${fmtEval(p.eval)} for you, ${p.myClock != null ? fmtClock(p.myClock * 10) + ' on your clock' : ''}; ${esc(p.how)}</dd></dl>`;
    }
    if (g.blind && !g.done) {
      html += g.hidden
        ? `<p class="small">${g.peeking ? 'Pieces shown until your next move (counts as a peek).' : `Only the last move is shown${S.oppArrow !== false ? ', the opponent\'s with an arrow' : ''}. Play on the empty board or type your moves.`}</p>`
        : '<p class="small"><b>Study the position.</b> The pieces disappear when you make your first move.</p>';
    }
    // Position info and hints are a setting (off by default); once the game is over they're shown.
    if (!S.eg.info && !g.done) html = '';
    const ms = g.blind ? BLIND_MS : S.eg.speed;
    const opp = g.opp === 'maia' ? `Maia${ratingsOff() ? '' : ` ${g.maiaElo}`} (human-like defence)${g.blind ? '; Stockfish judges your moves' : ''}`
      : `Stockfish, ${secs(ms)} per move`;
    if (S.eg.info || g.done) html += `<p class="muted small">Opponent: ${opp}.${g.optimal ? ` Fastest mate from here: ${g.optimal} moves.` : ''}</p>`;
    box.innerHTML = html;
    $('eg-actions').hidden = false;
    $('eg-giveup').hidden = g.done || g.alert || !g.moves;   // only once you've made a move
    $('eg-peek').hidden = !(g.blind && g.hidden && !g.done);
    $('eg-peek').textContent = g.peeking ? 'Hide pieces' : 'Show pieces';
    $('eg-continue').hidden = !(g.alert && !g.done);
    const tbk = (g.done || g.alert) && canTakeBack();
    $('eg-takeback').hidden = !tbk; $('eg-best').hidden = !tbk;
    $('eg-retry').hidden = !(g.done || g.alert);
    $('eg-vote').hidden = !g.done;
    $('eg-move-form').hidden = !(g.blind && !g.done);
  }

  // ------------------------------------------------------- scan games ---
  async function scan() {
    const site = $('eg-site').value, user = $('eg-user').value.trim();
    const max = Number($('eg-max').value);
    const lo = Number($('eg-min').value), hiRaw = $('eg-maxev').value;
    const hi = hiRaw === '' ? Infinity : Number(hiRaw);
    const other = $('eg-other').checked;
    const msg = (t) => { $('eg-msg').textContent = t; };
    if (!user) { msg('Enter a username first.'); return; }
    if (!(lo >= 0) || !(hi > lo)) { msg('Set an advantage range like 3 to 5.'); return; }
    $('eg-scan').disabled = true;
    try {
      msg('Loading your bullet games…');
      const games = await fetchGames({ site, user, speeds: ['bullet'], max, extra: true, onProgress: (n) => msg(`Loading your bullet games… ${n}`) });
      const lost = games.filter((x) => x.winner !== x.color && (other || x.status === 'outoftime'));
      if (!lost.length) { msg(`${games.length} bullet games, none ${other ? 'lost or drawn' : 'lost on time'}.`); return; }
      msg(`Starting Stockfish…`);
      await engine.start();
      const items = [];
      for (let i = 0; i < lost.length; i++) {
        msg(`Analysing game ${i + 1} of ${lost.length}… ${items.length} found`);
        const it = await findStart(lost[i], lo, hi);
        if (it) items.push(it);
      }
      S.egScan = { site, user, max, lo, hi: hiRaw === '' ? null : hi, other, at: Date.now(), games: games.length, checked: lost.length, items };
      ctx.save();
      msg(`${games.length} bullet games, ${lost.length} ${other ? 'not won' : 'lost on time'}: ${items.length} had a winning endgame in your range.`);
      renderList();
    } catch (err) {
      msg(`Couldn't scan: ${err.message}`);
    } finally { $('eg-scan').disabled = false; }
  }

  // Walk the game from the moment it became an endgame; the first position with you to
  // move and an advantage inside [lo, hi] is where training starts.
  async function findStart(game, lo, hi) {
    const c = new Chess();
    const fens = [c.fen()];
    for (const san of game.moves) { try { c.move(san); } catch { break; } fens.push(c.fen()); }
    const E = fens.findIndex((f) => majorsMinors(f) <= 6);
    if (E < 0) return null;
    const myTurn = game.color === 'white' ? 'w' : 'b';
    let firstChecked = null;
    for (let i = E; i < fens.length - 1; i++) {
      if (fens[i].split(' ')[1] !== myTurn) continue;
      const ch = new Chess(fens[i]);
      if (ch.isGameOver()) break;
      const r = await engine.search(fens[i], 'depth 12');
      const ev = pawns(r.score);
      if (firstChecked == null) firstChecked = i;
      if (ev >= lo && ev <= hi) {
        const clocks = game.clocks;
        const myClock = clocks ? (i >= 2 ? clocks[i - 2] : (game.clock?.initial ?? 0) * 100) : null;
        return {
          key: `${game.id}#${i}`, fen: fens[i], color: game.color, ply: i, eval: ev,
          how: i === firstChecked ? 'ahead from the start of the endgame' : 'the advantage arose in the endgame',
          myClock, inc: game.clock?.increment ?? 0, url: `${game.url}#${i}`, opponent: game.opponent,
          date: game.date, status: game.status, pieces: pieceCount(fens[i]),
        };
      }
    }
    return null;
  }

  // ------------------------------------------------------------ drills ---
  async function makeDrill(type) {
    const d = DRILLS[type];
    $('eg-drill-msg').textContent = 'Setting up a position…';
    await engine.start().catch((e) => { $('eg-drill-msg').textContent = `Stockfish couldn't start: ${e.message}.`; throw e; });
    for (let attempt = 0; attempt < 60; attempt++) {
      const fen = randomPosition(d);
      if (!fen) continue;
      const r = await engine.search(fen, 'depth 10');
      const ev = pawns(r.score);
      if (ev >= d.min) { $('eg-drill-msg').textContent = ''; return { key: `drill:${type}`, drill: type, fen, color: 'white' }; }
    }
    $('eg-drill-msg').textContent = 'Could not find a good position; try again.';
    return null;
  }
  function randomPosition(d) {
    const sq = () => 'abcdefgh'[Math.floor(Math.random() * 8)] + (1 + Math.floor(Math.random() * 8));
    const c = new Chess();
    c.clear();
    const used = new Set();
    const put = (p) => {
      for (let k = 0; k < 50; k++) {
        const s = sq();
        if (used.has(s)) continue;
        const color = p === p.toUpperCase() ? 'w' : 'b';
        if (p.toLowerCase() === 'p' && /[18]$/.test(s)) continue;
        c.put({ type: p.toLowerCase(), color }, s); used.add(s); return s;
      }
      return null;
    };
    const placed = [...d.pieces, ...d.def].map((p) => [p, put(p)]);
    if (placed.some(([, s]) => !s)) return null;
    // two bishops must stand on different square colours
    const bs = placed.filter(([p]) => p === 'B').map(([, s]) => (s.charCodeAt(0) + Number(s[1])) % 2);
    if (bs.length === 2 && bs[0] === bs[1]) return null;
    const fen = c.fen().replace(/ w .*/, ' w - - 0 1');
    try {
      const t = new Chess(fen);
      // black must not be in check while it's White to move; no game-over positions
      const black = new Chess(fen.replace(' w ', ' b '));
      if (black.inCheck() || t.isGameOver()) return null;
      // no free gifts: White not in check and nothing to capture on move one (e.g. Kxr in Q vs R)
      if (t.inCheck() || t.moves({ verbose: true }).some((m) => m.captured)) return null;
      return fen;
    } catch { return null; }
  }

  // -------------------------------------------------------------- list ---
  function results(key) { return (ctx.progress.endgames || []).filter((a) => a.key === key); }
  function renderList() {
    const sc = S.egScan;
    if (sc) {
      $('eg-site').value = sc.site; $('eg-user').value = sc.user; $('eg-max').value = String(sc.max);
      $('eg-min').value = sc.lo; $('eg-maxev').value = sc.hi ?? ''; $('eg-other').checked = !!sc.other;
    }
    if (!sc || !sc.items.length) { $('eg-list').innerHTML = ''; return; }
    $('eg-list').innerHTML = sc.items.map((it, i) => {
      const r = results(it.key);
      const best = r.filter((a) => a.ok && a.mode !== 'blind').sort((a, b) => a.used - b.used)[0];
      const last = r[r.length - 1];
      const mark = last ? (last.ok ? '<span class="ok">✓</span>' : '<span class="ko">✗</span>') : '';
      return `<button type="button" class="eg-row${g && g.pos.key === it.key ? ' on' : ''}" data-i="${i}">
        <span>${mark} vs ${esc(it.opponent)} <small class="muted">${new Date(it.date).toLocaleDateString()}</small></span>
        <span class="muted small">${fmtEval(it.eval)} · ${it.pieces} pieces${it.myClock != null ? ` · ${fmtClock(it.myClock * 10)}` : ''}${best ? ` · best ${(best.used / 1000).toFixed(1)} s` : ''}</span></button>`;
    }).join('');
  }

  // ------------------------------------------------------------- options --
  const secs = (ms) => `${(ms / 1000).toLocaleString('en', { maximumFractionDigits: 1 })} s`;
  function renderOptions() {
    for (const el of document.querySelectorAll('input[name=eg-clock]')) el.checked = el.value === S.eg.clock;
    $('eg-secs').value = S.eg.secs; $('eg-inc').value = S.eg.inc; $('eg-drill-secs').value = S.eg.drillSecs;
    // Maia's rating only when you play Maia
    $('eg-opp').value = S.eg.opp;
    const sel = $('eg-maia-elo');
    if (!sel.options.length) {
      sel.innerHTML = '<option value="mine"></option>' + Array.from({ length: (MAIA_MAX - MAIA_MIN) / 100 + 1 }, (_, i) => MAIA_MIN + i * 100)
        .map((r) => `<option value="${r}">${r}</option>`).join('');
    }
    sel.options[0].textContent = ratingsOff() ? 'your rating vs Maia' : `your rating vs Maia (${maiaEloFor('mine')})`;
    sel.value = String(S.eg.maiaElo);
    $('eg-maia-row').hidden = S.eg.opp !== 'maia';
    $('eg-maia-note').hidden = S.eg.opp !== 'maia';
    $('eg-maia-note').textContent = maia.downloaded ? 'Maia defends like a human of that rating: realistic, not perfect.'
      : `Maia defends like a human of that rating. It downloads once (about ${MAIA_MB} MB) when your first game with it starts.`;
  }
  function bind() {
    $('eg-scan').onclick = scan;
    $('eg-list').onclick = (e) => { const b = e.target.closest('.eg-row'); if (b) { startGame(S.egScan.items[Number(b.dataset.i)]); renderList(); } };
    // A drill starts as soon as you pick it in the Endgame settings, which then close.
    $('eg-drills').onclick = async (e) => {
      const b = e.target.closest('button[data-drill]'); if (!b) return;
      const pos = await makeDrill(b.dataset.drill).catch(() => null);
      if (pos) { ctx.closeSettings?.(); startGame(pos); }
    };
    $('eg-info').addEventListener('click', (e) => { if (e.target.closest('[data-eg-tune]')) ctx.openSettings?.(); });
    $('eg-retry').onclick = () => g && startGame(g.pos);
    $('eg-continue').onclick = () => clearAlert();
    $('eg-takeback').onclick = () => takeBack();
    $('eg-best').onclick = () => showBest();
    $('eg-pop-actions').onclick = (e) => { const b = e.target.closest('button[data-act]'); if (b) popAction(b.dataset.act); };
    $('eg-pop-x').onclick = () => hidePop();
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && visible && !$('eg-pop').hidden) { e.preventDefault(); hidePop(); } });
    $('eb-level').onchange = (e) => {
      const v = e.target.value;
      S.eg.blind.level = v;
      if (LEVELS[v]) Object.assign(S.eg.blind, LEVELS[v]);
      ctx.save(); renderMode(); settingsChanged();
    };
    $('eb-info').onchange = (e) => { S.eg.info = e.target.checked; ctx.save(); renderPlayInfo(); };
    $('eg-peek').onclick = () => {
      if (!g || !g.blind || g.done) return;
      g.peeking = !g.peeking;
      if (g.peeking) g.peeks++;
      syncBoard(cg.state.lastMove);
      renderPlayInfo();
    };
    $('eg-move-form').onsubmit = (e) => { e.preventDefault(); typedMove($('eg-move').value); };
    $('eg-moves').onclick = (e) => { const m = e.target.closest('.m.click'); if (m && an?.active) an.goto(Number(m.dataset.p)); };
    $('eg-mode').onclick = (e) => { const b = e.target.closest('button[data-v]'); if (b) { S.eg.mode = b.dataset.v; ctx.save(); renderMode(); } };
    $('eb-arrow').onchange = (e) => { S.oppArrow = e.target.checked; ctx.save(); if (g) { syncBoard(cg.state.lastMove); renderPlayInfo(); } };
    // Changing a single filter by hand turns the difficulty into "Custom".
    // Changing the advantage range by hand makes the difficulty "Custom"; kind and pieces are separate.
    const bl = (id, fn, custom = true) => { $(id).onchange = (e) => {
      fn(e.target);
      if (custom) { S.eg.blind.level = 'custom'; $('eb-level').value = 'custom'; }
      ctx.save(); renderBlindMsg(); settingsChanged();
    }; };
    bl('eb-lo', (t) => { const v = Number(t.value); if (v >= 0) S.eg.blind.lo = v; });
    bl('eb-hi', (t) => { S.eg.blind.hi = t.value === '' ? null : Number(t.value); });
    bl('eb-mates', (t) => { S.eg.blind.mates = t.checked; });
    bl('eb-type', (t) => { S.eg.blind.type = t.value; }, false);
    bl('eb-pieces', (t) => { S.eg.blind.pieces = Number(t.value); }, false);
    // Typing a move anywhere in a blindfold game goes to the move box.
    document.addEventListener('keydown', (e) => {
      if (!visible || !g || !g.blind || g.done) return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^[a-hKQRBNOo0-8xX=]$/.test(e.key)) $('eg-move').focus();
    });
    $('eg-giveup').onclick = () => g && !g.done && g.moves && finish(false, 'Gave up');
    // thumbs up/down once the position is over: the vote is saved (progress.votes, under the
    // position's key, with its FEN) and the next position starts
    const vote = (v) => {
      if (!g || !g.done) return;
      const now = Date.now();
      (ctx.progress.votes ||= []).push({ u: newId(now), id: g.pos.key, v, t: now, fen: g.pos.fen });
      ctx.saveProgress();
      $('eg-next').click();
    };
    $('eg-vote-up').onclick = () => vote(1);
    $('eg-vote-down').onclick = () => vote(-1);
    $('eg-next').onclick = () => {
      if (!g) return;
      if (g.pos.drill) { makeDrill(g.pos.drill).then((p) => p && startGame(p)); return; }
      if (g.pos.src === 'puzzle') { startPuzzleEnding(); return; }
      const items = S.egScan?.items || [];
      const i = items.findIndex((x) => x.key === g.pos.key);
      if (items.length) startGame(items[(i + 1) % items.length]);
      renderList();
    };
    for (const el of document.querySelectorAll('input[name=eg-clock]')) el.onchange = () => { S.eg.clock = el.value; ctx.save(); };
    const num = (id, key) => { $(id).onchange = (e) => { const v = Number(e.target.value); if (v >= 0) { S.eg[key] = v; ctx.save(); } }; };
    num('eg-secs', 'secs'); num('eg-inc', 'inc'); num('eg-drill-secs', 'drillSecs');
    // Before your first move the opponent can still be changed for the position on the board.
    const oppChanged = () => { if (untouched()) { g.opp = S.eg.opp; g.maiaElo = maiaEloNow(); renderPlayInfo(); } renderOppName(); };
    $('eg-opp').onchange = (e) => { S.eg.opp = e.target.value; ctx.save(); renderOptions(); oppChanged(); };
    $('eg-maia-elo').onchange = (e) => { const v = e.target.value; S.eg.maiaElo = v === 'mine' ? v : Number(v); ctx.save(); oppChanged(); };
  }
  bind();
  // Settings → hide ratings switched on or off (show() draws it all anyway)
  document.addEventListener('vc:ratings', () => { if (visible) { renderOptions(); renderPlayInfo(); renderOppName(); } });

  return {
    show() {
      visible = true; ensureBoard(); renderOptions(); renderMode(); renderList(); renderPlayInfo(); renderOppName();
      if (g && !g.done && g.pausedAt != null) { g.pausedAt = null; if (!g.thinking) startClock(); }
      cg.redrawAll();
      // like Tactics: a position is ready when you open the section
      if (!g && egMode() === 'blind' && !autoStart) autoStart = startPuzzleEnding({ quiet: true }).finally(() => { autoStart = null; });
    },
    renderSettings() { renderOptions(); renderMode(); renderList(); },
    hide() {
      visible = false;
      if (g && !g.done && g.turnStart != null) { stopClock(); g.pausedAt = Date.now(); }
    },
    boardEl: () => $('eg-board'),
    /** The installed app: the notes of the batches it keeps, for offline use. */
    keepAhead: () => loadPositions().catch(() => {}),
    /** Tests: notes loaded, positions. */
    get parts() { return { notes: noted.size, positions: EGP?.length || 0 }; },
    start: (pos) => startGame(pos),     // used by the automated tests
    next: () => startPuzzleEnding(),    // a new position from the settings (tests; the app starts one by itself)
    get state() { return g; },
  };
}
