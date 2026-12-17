// Play Maia: full games from move 1 against Maia-3, blindfold, rated or casual.
// Maia plays at your current rating (Glicko-2, start 1500), so after each result both your
// rating and Maia's strength move. One rating per mode ("view") and time control (progress-model.js
// maiaKey). Since December 2026 games are untimed and blindfold only: the clock (src/timecontrol.js:
// how long Maia takes) and games with the normal board are parked (src/features.js maiaClock, maiaBoard).
// Four modes (December 2026), easiest first: round pieces (the board, every piece a plain checkers stone),
// hidden pieces (the empty board), legal moves (no board: the moves so far and a button for each
// legal move) and keyboard (no board: typed or on the keypad). On a board, moves are played on it or
// typed. The settings sit behind the icon in the panel.
import { makeBoard } from './board.js';
import { Chess } from 'chess.js';
import { createAnalysis } from './analysis.js';
import { glicko2 } from './glicko2.js';
import { interpret, resolveMove, isPromotion } from './notation.js';
import { blindInput } from './blindinput.js';
import { maia, clampElo, MAIA_MB, MAIA_MIN, MAIA_MAX, uciOf } from './maia.js';
import { newId, MAIA_START as START, MAIA_RD, maiaKey } from './progress-model.js';
import { TIME_CONTROLS, parseTc, tcName, maiaThinkMs } from './timecontrol.js';
import { FEATURES } from './features.js';
import { $, esc, dests, ratingsOff } from './util.js';
import { played } from './counter.js';

const RESIGN_BELOW = 0.04;     // Maia resigns when its winning chances stay below 4% …
const RESIGN_STREAK = 3;       // … for three of its moves in a row …
const RESIGN_MIN_PLY = 20;     // … and the game is at least 10 moves old
const DRAW_MIN_PLY = 30;
const fmtR = (t) => `${Math.round(t.r)}${t.rd > 110 ? '?' : ''}`;
/** The modes, easiest first; each has its own rating (maiaKey(view)). "blind" kept its old name. */
export const PLAY_VIEWS = [['round', 'Round pieces'], ['blind', 'Hidden pieces'], ['moves', 'Legal moves'], ['keys', 'Keyboard']];
export const viewName = (v) => (PLAY_VIEWS.find(([k]) => k === v)?.[1] || (v === 'board' ? 'Board' : v));
const VIEW_NOTES = {
  round: 'The board with every piece as a plain stone, like in checkers: only its colour shows.',
  blind: 'The board without pieces: only the last move is marked.',
  moves: 'No board: the moves so far, and a button for each move you can play.',
  keys: 'No board: the moves so far. Type your move or use the keypad.',
  board: 'The normal board.',
};
const onBoard = (v) => v === 'round' || v === 'blind' || v === 'board';   // played on a board
const PIECE_ORDER = 'pnbrqk';

/** Fill in and update the Games settings (S.pl). Runs at start and again after settings come from
 *  a backup file, which may be older than some of them. */
export function playSettings(S) {
  if (!S.pl || typeof S.pl !== 'object') S.pl = { color: 'random', view: 'blind', elo: 'auto' };
  S.pl.mode ||= 'rated';                                // 'rated' or 'casual' (never changes the rating)
  // Legal moves mode: what the move buttons tell you (like blindfold apps: mate hidden by default)
  S.pl.lmMate ??= false; S.pl.lmCheck ??= true; S.pl.lmTake ??= true;
  S.pl.tc ||= 'untimed';                                // a time control from TIME_CONTROLS
  // Untimed is the default until you pick a time control yourself. Settings from before December
  // 2026 (time controls were new and got tried out) start on Untimed once.
  if (!S.pl.tcV) { S.pl.tc = 'untimed'; S.pl.tcV = 1; }
}

export function initPlay(ctx) {
  // ctx: { settings, save(), progress (getter), saveProgress(), boardLook(el) }
  const S = ctx.settings;
  playSettings(S);
  // The Games tab is Play Maia only (the miniatures moved to More → Memorisation, src/memo.js).
  const section = () => 'maia';
  // parked: the stored choices are kept for when the features come back
  const views = () => PLAY_VIEWS.map(([v]) => v).concat(FEATURES.maiaBoard ? ['board'] : []);
  const viewNow = () => (views().includes(S.pl.view) ? S.pl.view : 'blind');
  const tcNow = () => (FEATURES.maiaClock ? S.pl.tc : 'untimed');
  let cg = null, g = null, visible = false;

  const store = () => {
    const p = ctx.progress;
    p.maia ||= {};
    p.maia.blind ||= { ...START };
    p.maia.board ||= { ...START };
    for (const [v] of PLAY_VIEWS) p.maia[v] ||= { ...START };
    p.maia.games ||= [];
    return p.maia;
  };
  // the rating for a view and time control (default: the game on, else the chosen ones)
  const track = (v, tc) => {
    const live = g && !g.done;
    const k = maiaKey(v || (live ? g.view : viewNow()), tc || (live ? g.tc : tcNow()));
    const st = store();
    return st[k] ||= { ...START };
  };
  const maiaElo = () => (S.pl.elo === 'auto' ? clampElo(track(viewNow(), tcNow()).r) : Number(S.pl.elo));

  // ------------------------------------------------------------- board ---
  function ensureBoard() {
    if (cg) return;
    cg = makeBoard($('pl-board'), {
      animation: { enabled: true, duration: 150 },
      highlight: { lastMove: true, check: true },
      movable: { free: false, showDests: false, events: { after: (from, to) => play({ from, to, promotion: 'q' }) } },
      premovable: { enabled: false }, draggable: { enabled: true, showGhost: true }, drawable: { enabled: true },
    });
    ctx.boardLook($('pl-board'));
    // Blindfold games: moves on the board go through blindinput.js (no feedback about the position).
    bi = blindInput(cg, $('pl-board'), { active: () => !!(g && (g.view === 'blind' || g.view === 'round') && !g.done && !an?.active), color: () => g.color,
      promotes: (from, to) => isPromotion(g.ch, from, to), onMove: boardMove });
    an = createAnalysis({ cg, box: $('pl-an'), settings: S, save: ctx.save, nav: true, keys: true,
      onView: ({ k }) => { anK = k; renderMoves(); } });
  }
  let an = null, anK = null;   // looking back after the game (analysis.js)
  let bi = null;               // mouse/touch moves in blindfold games (blindinput.js)
  // What the board shows: no pieces (hidden), stones (round), or the real pieces (peeking, after the
  // game, the parked board mode). Before a game it shows the chosen mode's look.
  function look() {
    const live = g && !g.done;
    const v = live ? g.view : viewNow(), cover = !live || !g.peeking;
    $('pl-board').classList.toggle('blind', !!live && cover && v === 'blind');
    $('pl-board').classList.toggle('round', cover && v === 'round' && !(g && g.done));
  }
  function sync(lastMove) {
    if (!g || !cg || an?.active) return;
    look();
    const c = g.ch, turn = c.turn() === 'w' ? 'white' : 'black';
    const plain = g.done || g.peeking || g.view === 'board';
    cg.set({ fen: c.fen(), orientation: g.color, turnColor: turn, lastMove,
      check: c.inCheck() && plain ? turn : false,          // the red glow would give the king away
      movable: { color: g.done || g.view !== 'board' ? undefined : g.color,
        dests: g.done || g.view !== 'board' || g.thinking || turn !== g.color ? new Map() : dests(c) } });
    // On the blindfold boards: a quiet Lichess-style arrow for Maia's last move (setting, on by default).
    const h = c.history({ verbose: true }), last = h[h.length - 1];
    cg.setAutoShapes((g.view === 'blind' || g.view === 'round') && S.oppArrow !== false && last && last.color !== g.color[0]
      ? [{ orig: last.from, dest: last.to, brush: 'paleBlue' }] : []);
  }
  // The board column is shown in the board modes, while peeking and after a game (to look back);
  // the modes without a board hide it (main.js puts the panel in its place).
  function boardShown() {
    if (section() !== 'maia') return true;
    if (g && !g.done) return onBoard(g.view) || g.peeking;
    return !!g || onBoard(viewNow());
  }
  const lastMove = () => { const h = g.ch.history({ verbose: true }); const m = h[h.length - 1]; return m ? [m.from, m.to] : undefined; };

  // ------------------------------------------------------- legal moves ---
  // A move as its button shows it: SAN without what the settings hide (mate, check, capture). With
  // mate hidden but checks shown, a mate shows as a check (which it also is).
  function legalText(m) {
    const mate = m.san.endsWith('#'), check = mate || m.san.endsWith('+');
    let s = m.san.replace(/[+#]$/, '');
    if (!S.pl.lmTake) s = s.replace('x', '');
    if (mate && S.pl.lmMate) s += '#';
    else if (check && S.pl.lmCheck) s += '+';
    return s;
  }
  // pawn moves first, then knight, bishop, rook, queen, king, castling; alphabetical within
  const legalKey = (m) => (m.san.startsWith('O-O') ? `9${m.san.length}` : `${PIECE_ORDER.indexOf(m.piece)}${m.san.replace(/[x+#]/g, '')}`);
  let legalNow = [];
  function renderLegal() {
    const el = $('pl-legal');
    const on = !!(g && !g.done && g.view === 'moves');
    el.hidden = !on;
    const mine = on && !g.thinking && (g.ch.turn() === 'w' ? 'white' : 'black') === g.color;
    legalNow = mine ? g.ch.moves({ verbose: true }).sort((a, b) => (legalKey(a) < legalKey(b) ? -1 : 1)) : [];
    el.innerHTML = legalNow.map((m, i) => `<button type="button" data-i="${i}">${esc(legalText(m))}</button>`).join('');
  }
  // the line above the moves in the modes without a board: whose move, and Maia's last one
  function renderStatus() {
    const el = $('pl-status');
    const on = !!(g && !g.done && !onBoard(g.view));
    el.hidden = !on;
    if (!on) { el.textContent = ''; return; }
    const h = g.san.length, last = g.san[h - 1];
    const lastTxt = last ? `Maia played ${Math.floor((h - 1) / 2) + 1}.${h % 2 ? '' : '..'} ${last}. ` : '';
    el.textContent = g.thinking ? 'Maia is thinking…' : (g.ch.turn() === 'w' ? 'white' : 'black') === g.color
      ? `${lastTxt}Your move${h ? '' : ` (you play ${g.color === 'white' ? 'White' : 'Black'})`}.` : '';
  }

  // -------------------------------------------------------------- game ---
  async function start() {
    if (g && !g.done) return;
    if (!maia.downloaded || !maia.ready) {
      $('pl-new').disabled = true;
      try { await download(); } catch { $('pl-new').disabled = false; return; }
      $('pl-new').disabled = false;
    }
    const color = S.pl.color === 'random' ? (Math.random() < 0.5 ? 'white' : 'black') : S.pl.color;
    const c = parseTc(tcNow());
    g = { ch: new Chess(), color, view: viewNow(), tc: tcNow(), elo: maiaElo(), casual: S.pl.mode === 'casual', peeks: 0, peeking: false, done: false,
      thinking: false, san: [], uci: [], low: 0, wdl: null,
      clock: c ? { me: c.ms, them: c.ms, inc: c.inc, turnStart: null } : null };
    startTick();
    ensureBoard();
    an.close(); anK = null;
    bi.cancel();
    $('pl-result').textContent = ''; $('pl-result').className = 'feedback';
    $('pl-note').textContent = ''; $('pl-move').value = '';
    ctx.layout?.();
    sync(undefined);
    render(); renderMoves();
    if (color === 'black') maiaMove();
  }

  async function download() {
    const box = $('pl-dl');
    box.innerHTML = `${maia.downloaded ? 'Loading' : 'Downloading'} Maia… <div class="progress"><i></i></div>`;
    const bar = box.querySelector('.progress > i');
    try {
      await maia.load((l, t) => { bar.style.width = `${Math.round((100 * l) / t)}%`; });
      box.textContent = '';
    } catch (e) {
      box.textContent = `Couldn't load Maia: ${e.message}`;
      throw e;
    } finally { render(); }
  }

  async function maiaMove() {
    const my = g;
    g.thinking = true;
    sync(lastMove()); render();
    let r;
    try {
      const t0 = performance.now();
      r = await maia.pick({ fen: g.ch.fen(), history: g.uci, elo: g.elo, oppElo: clampElo(track(g.view, g.tc).r) });
      if (my !== g || g.done) return;
      // on the clock Maia takes a human-like time (timecontrol.js); untimed: just not instantly
      const wait = maiaThinkMs({ tc: g.tc, ply: g.san.length, leftMs: left('them'), top: r.top ?? 0.5, computedMs: performance.now() - t0 });
      if (wait > 0) await new Promise((res) => setTimeout(res, wait));
    } catch (e) {
      if (my === g) { g.thinking = false; $('pl-note').textContent = `Maia couldn't move: ${e.message}`; render(); }
      return;
    }
    if (my !== g || g.done) return;
    g.thinking = false;
    g.wdl = r.wdl;                                      // Maia's view: it is the side to move
    const chances = r.wdl.win + 0.5 * r.wdl.draw;
    g.low = chances < RESIGN_BELOW ? g.low + 1 : 0;
    if (g.low >= RESIGN_STREAK && g.san.length >= RESIGN_MIN_PLY) { finish(1, 'Maia resigned'); return; }
    const m = g.ch.move({ from: r.uci.slice(0, 2), to: r.uci.slice(2, 4), promotion: r.uci[4] || undefined });
    g.san.push(m.san); g.uci.push(uciOf(m));
    punch('them');
    sync([m.from, m.to]); renderMoves(); render();
    checkEnd();
  }

  // ------------------------------------------------------------ clocks ---
  // Lichess-style: the clocks start once both sides have made their first move; after each move
  // the mover's time is used up and the increment added. Running out loses, unless the other side
  // has too little material to mate (then it's a draw).
  let tick = null;
  const turnSide = () => ((g.ch.turn() === 'w' ? 'white' : 'black') === g.color ? 'me' : 'them');
  function left(side) {
    const c = g?.clock;
    if (!c) return Infinity;
    const running = c.turnStart != null && !g.done && turnSide() === side;
    return c[side] - (running ? performance.now() - c.turnStart : 0);
  }
  function punch(side) {          // `side` just moved
    const c = g.clock;
    if (!c) return;
    const now = performance.now();
    if (c.turnStart != null) c[side] = c[side] - (now - c.turnStart) + c.inc;
    c.turnStart = g.san.length >= 2 ? now : null;
  }
  function startTick() { clearInterval(tick); tick = g.clock ? setInterval(onTick, 100) : null; renderClocks(); }
  function onTick() {
    if (!g || g.done || !g.clock) { clearInterval(tick); tick = null; renderClocks(); return; }
    renderClocks();
    const side = turnSide();
    if (g.clock.turnStart != null && left(side) <= 0) flag(side);
  }
  // can this side still mate? (king alone, or king and one bishop or knight, can't)
  function canMate(color) {
    const pcs = g.ch.board().flat().filter((x) => x && x.color === color[0] && x.type !== 'k');
    return !(pcs.length === 0 || (pcs.length === 1 && (pcs[0].type === 'b' || pcs[0].type === 'n')));
  }
  function flag(side) {
    g.clock[side] = 0; g.clock.turnStart = null;
    const other = side === 'me' ? (g.color === 'white' ? 'black' : 'white') : g.color;
    if (!canMate(other)) finish(0.5, side === 'me' ? 'Time out; Maia can\'t mate' : 'Maia ran out of time; you can\'t mate');
    else finish(side === 'me' ? 0 : 1, side === 'me' ? 'Out of time' : 'Maia ran out of time');
  }
  const fmtClock = (ms) => {
    ms = Math.max(0, ms);
    const s = Math.floor(ms / 1000), m = Math.floor(s / 60);
    return ms < 10000 ? `${m}:${String(s % 60).padStart(2, '0')}.${Math.floor((ms % 1000) / 100)}` : `${m}:${String(s % 60).padStart(2, '0')}`;
  };
  function renderClocks() {
    const on = !!(g && g.clock);
    for (const side of ['me', 'them']) {
      const el = $(`pl-clock-${side}`);
      el.hidden = !on;
      if (!on) continue;
      const v = left(side);
      el.textContent = fmtClock(v);
      el.classList.toggle('running', !g.done && g.clock.turnStart != null && turnSide() === side);
      el.classList.toggle('low', v < 10000 && !g.done);
    }
  }

  function play(mv) {
    if (!g || g.done || g.thinking) return false;
    if ((g.ch.turn() === 'w' ? 'white' : 'black') !== g.color) return false;
    let m;
    try { m = g.ch.move(mv); } catch { sync(lastMove()); return false; }
    g.san.push(m.san); g.uci.push(uciOf(m));
    punch('me');
    if (g.clock && g.clock.me <= 0) { flag('me'); return true; }
    g.peeking = false;                                   // "Show pieces" lasts until your next move
    $('pl-note').textContent = '';
    sync([m.from, m.to]); renderMoves(); render();
    if (!checkEnd()) maiaMove();
    return true;
  }
  // Blindfold, moved on the board: an impossible move (or one while Maia thinks) does nothing.
  function boardMove(mv) {
    if (!g || g.done || g.thinking || (g.ch.turn() === 'w' ? 'white' : 'black') !== g.color) return;
    const m = resolveMove(g.ch, mv);
    if (m) play({ from: m.from, to: m.to, promotion: m.promotion });
  }
  function typed(text) {
    const note = (t) => { $('pl-note').textContent = t; $('pl-move').select(); };
    if (!g || g.done || !text.trim()) return;
    if (g.thinking) { note('Wait for Maia to move.'); return; }
    const { syntax, cands, needPiece } = interpret(g.ch, text);
    if (!syntax) { note('Write moves like Nf3, exd5, e8=Q or O-O.'); return; }
    if (needPiece) { note(`Which piece? Add it: ${needPiece}=Q, =N, =R or =B.`); return; }
    if (!cands.length) { note(`${text.trim()} isn't legal here.`); return; }
    if (cands.length > 1) { note(`${text.trim()} could be ${cands.map((m) => m.san).join(' or ')}.`); return; }
    $('pl-move').value = '';
    play({ from: cands[0].from, to: cands[0].to, promotion: cands[0].promotion });
  }

  function checkEnd() {
    const c = g.ch;
    if (c.isCheckmate()) { const loser = c.turn() === 'w' ? 'white' : 'black'; finish(loser === g.color ? 0 : 1, 'Checkmate'); return true; }
    if (c.isStalemate()) { finish(0.5, 'Stalemate'); return true; }
    if (c.isInsufficientMaterial()) { finish(0.5, 'Insufficient material'); return true; }
    if (c.isThreefoldRepetition()) { finish(0.5, 'Threefold repetition'); return true; }
    if (c.isDraw()) { finish(0.5, 'Fifty-move rule'); return true; }
    return false;
  }

  function finish(score, reason) {
    if (g.clock && g.clock.turnStart != null) { const side = turnSide(); g.clock[side] = left(side); g.clock.turnStart = null; }
    g.done = true; g.thinking = false; g.peeking = false;
    clearInterval(tick); tick = null; renderClocks();
    bi?.cancel();
    const mine = Math.ceil(g.san.length / 2) - (g.color === 'black' && g.san.length % 2 ? 1 : 0);
    // Peeking in a blindfold game: a win or draw no longer counts, but a loss still does,
    // so peeking never protects your rating.
    const peeked = g.view !== 'board' && g.peeks > 0;
    const rated = !g.casual && mine >= 2 && (!peeked || score === 0);
    const st = store(), key = maiaKey(g.view, g.tc);
    const before = { ...track(g.view, g.tc) };
    let after = before;
    if (rated) { after = glicko2(before, { r: g.elo, rd: MAIA_RD }, score); st[key] = after; }
    g.score = score; g.reason = reason;
    g.pgn = pgn();
    const now = Date.now();
    st.games.push({ u: newId(now), t: now, color: g.color, view: g.view, ...(g.tc !== 'untimed' ? { tc: g.tc } : {}), elo: g.elo, score, reason, plies: g.san.length,
      peeks: g.peeks, rated, ...(g.casual ? { casual: true } : {}), before: Math.round(before.r), after: Math.round(after.r), pgn: g.pgn });
    // every result stays (ratings are recalculated from them when merging); only the moves of
    // games older than the last 300 are dropped to save space
    for (let i = 0; i < st.games.length - 300; i++) delete st.games[i].pgn;
    ctx.saveProgress();
    played('maia', g.elo, score === 1);
    const what = score === 1 ? 'You won' : score === 0 ? 'Maia won' : 'Draw';
    const d = Math.round(after.r) - Math.round(before.r);
    const plain = `${what}: ${reason.toLowerCase()}.`;
    let text = plain;
    if (rated) text += ` Rating ${fmtR(before)} → ${fmtR(after)} (${d >= 0 ? '+' : ''}${d}).${peeked ? ' You peeked: losses still count.' : ''}`;
    else text += g.casual ? ' Casual game: rating unchanged.' : mine < 2 ? ' Unrated: too short.' : ` Unrated: you peeked, so a ${score === 1 ? 'win' : 'draw'} doesn't count.`;
    g.results = { text, plain };   // with ratings hidden (Settings): the plain one
    $('pl-result').textContent = ratingsOff() ? plain : text;
    $('pl-result').className = 'feedback ' + (score === 1 ? 'good' : score === 0 ? 'bad' : '');
    ctx.layout?.();                                      // the board comes back to look at the game
    sync(lastMove());
    ensureBoard();
    an.open({ startFen: new Chess().fen(), sans: g.san, orientation: g.color });   // look back, Stockfish on request
    renderMoves(); render(); renderHist();
  }

  function pgn() {
    const res = g.score === 0.5 ? '1/2-1/2' : (g.score === 1) === (g.color === 'white') ? '1-0' : '0-1';
    const d = new Date();
    const me = `You (${fmtR(track(g.view, g.tc))})`, them = `Maia-3 ${g.elo}`;
    const c = parseTc(g.tc);
    const head = [['Event', g.view === 'board' ? 'visuallychess: game vs Maia' : `visuallychess: blindfold game vs Maia (${viewName(g.view).toLowerCase()})`],
      ['Date', `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`],
      ['White', g.color === 'white' ? me : them], ['Black', g.color === 'white' ? them : me],
      ['Result', res], ['TimeControl', c ? `${c.ms / 1000}+${c.inc / 1000}` : '-'], ['Termination', g.reason]].map(([k, v]) => `[${k} "${v}"]`).join('\n');
    let body = '';
    g.san.forEach((s, i) => { body += (i % 2 === 0 ? `${i / 2 + 1}. ` : '') + s + ' '; });
    return `${head}\n\n${body}${res}\n`;
  }

  // ------------------------------------------------------------ render ---
  function renderMoves() {
    const el = $('pl-moves');
    // the input says which side you play; no list until the first move
    if (g) $('pl-move').placeholder = `${g.color === 'white' ? 'White to move, e.g. Nf3' : 'Black to move, e.g. Nf6'}`;
    if (!g || !g.san.length) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    let html = '';
    const look = an?.active;
    const cell = (k) => (k < g.san.length ? `<span class="m${look ? ' click' : ''}${look && anK === k + 1 ? ' cur' : ''}" data-p="${k + 1}">${esc(g.san[k])}</span>` : '<span></span>');
    for (let i = 0; i < g.san.length; i += 2) html += `<li><span class="n">${i / 2 + 1}.</span>${cell(i)}${cell(i + 1)}</li>`;
    el.innerHTML = html;
    const curEl = look && el.querySelector('.cur');
    if (curEl) { if (curEl.offsetTop < el.scrollTop || curEl.offsetTop > el.scrollTop + el.clientHeight - 30) el.scrollTop = curEl.offsetTop - el.clientHeight / 2; }
    else if (!look) el.scrollTop = el.scrollHeight;
  }
  function render() {
    ctx.layout?.();
    const playing = !!(g && !g.done);
    const view = playing ? g.view : viewNow();
    const tc = playing ? g.tc : tcNow();
    // the line at the top of the panel: what kind of game
    const color = playing ? g.color : S.pl.color, casual = playing ? g.casual : S.pl.mode === 'casual';
    $('pl-track').textContent = [casual ? 'Casual' : 'Rated', color === 'random' ? 'random colour' : `as ${color === 'white' ? 'White' : 'Black'}`,
      FEATURES.maiaClock ? tcName(tc).toLowerCase() : '', viewName(view).toLowerCase()].filter(Boolean).join(' · ');
    // with ratings hidden (Settings), the names go without numbers: Maia's is usually yours
    const off = ratingsOff();
    const maiaNow = off ? '' : ` · ${playing || (g && g.done) ? g.elo : maiaElo()}`, youNow = off ? '' : ` · ${fmtR(track(view, tc))}`;
    $('pl-top').textContent = `Maia-3${maiaNow}`;
    $('pl-bottom').textContent = `You${youNow}`;
    // without a board, the names that stand above and below it go into the panel
    const vs = $('pl-vs');
    vs.hidden = boardShown();
    vs.innerHTML = `<span>You${youNow}${playing ? ` · ${g.color === 'white' ? 'White' : 'Black'}` : ''}</span><span>Maia-3${maiaNow}</span>`;
    look();
    $('pl-tc').innerHTML = TIME_CONTROLS.map(([k, cat]) => `<button type="button" data-v="${k}" aria-pressed="${k === S.pl.tc}"${playing ? ' disabled' : ''}>`
      + (k === 'untimed' ? `<b class="tc-untimed">Untimed</b>` : `<b>${k}</b><small>${cat}</small>`) + '</button>').join('');
    renderClocks();
    // Kept short: the board, the move list and the buttons say the rest.
    let info = '';
    if (!g && !maia.downloaded) info = `<p class="muted small">Maia needs a one-time download of about ${MAIA_MB} MB from this site; after that it works offline. Nothing is sent anywhere.</p>`;
    else if (playing && g.peeking) info = `<p class="small">${onBoard(g.view) ? 'Pieces' : 'Board'} shown until your next move.${g.casual ? '' : ' A win or draw won\'t count now; a loss still will.'}</p>`;
    $('pl-info').innerHTML = info;
    $('pl-move-form').hidden = !playing || g.view === 'moves';
    $('pl-peek').hidden = !(playing && g.view !== 'board');
    $('pl-peek').textContent = `${g && g.peeking ? 'Hide' : 'Show'} ${g && onBoard(g.view) ? 'pieces' : 'board'}`;
    renderLegal(); renderStatus();
    $('pl-draw').hidden = !playing; $('pl-resign').hidden = !playing;
    $('pl-copy').hidden = !(g && g.done);
    $('pl-new').hidden = playing;
    $('pl-new').textContent = !maia.downloaded ? `Download Maia (${MAIA_MB} MB) and play` : g ? 'Play again' : 'Start a game';
    for (const b of $('pl-color').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === S.pl.color));
    // the mode picker sits above "Start a game" (the mode can't change during a game)
    $('pl-view-row').hidden = playing;
    for (const b of $('pl-view').querySelectorAll('button')) { b.setAttribute('aria-pressed', String(b.dataset.v === viewNow())); b.disabled = playing; }
    $('pl-view-note').textContent = VIEW_NOTES[viewNow()] || '';
    $('pl-lm-mate').checked = S.pl.lmMate; $('pl-lm-check').checked = S.pl.lmCheck; $('pl-lm-take').checked = S.pl.lmTake;
    for (const b of $('pl-mode').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === S.pl.mode));
    $('pl-arrow').checked = S.oppArrow !== false;
    const sel = $('pl-elo');
    if (!sel.options.length) {
      sel.innerHTML = '<option value="auto">your rating (recommended)</option>'
        + Array.from({ length: (MAIA_MAX - MAIA_MIN) / 100 + 1 }, (_, i) => MAIA_MIN + i * 100).map((r) => `<option value="${r}">${r}</option>`).join('');
    }
    sel.value = String(S.pl.elo);
    sel.options[0].textContent = ratingsOff() ? 'your rating (recommended)' : `your rating (now ${clampElo(track(viewNow(), tcNow()).r)})`;
  }
  function renderHist() {
    const games = store().games.slice(-15).reverse(), off = ratingsOff();
    $('pl-hist').hidden = !games.length;
    $('pl-list').innerHTML = games.map((x) => {
      const res = x.score === 1 ? '<b class="ok">Won</b>' : x.score === 0 ? '<b class="ko">Lost</b>' : '<b class="dr">Draw</b>';
      const d = x.after - x.before;
      const what = [(FEATURES.maiaClock || x.tc) && tcName(x.tc), viewName(x.view).toLowerCase(), x.view !== 'board' && x.peeks ? 'peeked' : '', `${Math.ceil(x.plies / 2)} moves`, x.reason.toLowerCase()].filter(Boolean);
      return `<div class="pl-row"><span>${res} vs Maia${off ? '' : ` ${x.elo}`} <small class="muted">· ${esc(what.join(' · '))}</small></span>`
        + `<span class="muted">${off ? (x.casual ? 'casual' : '') : x.rated ? `${x.after} (${d >= 0 ? '+' : ''}${d})` : x.casual ? 'casual' : 'unrated'}</span></div>`;
    }).join('');
  }
  function renderSection() {
    const m = section() === 'maia';
    $('pane-games').classList.toggle('maia', m);
    $('gm-col').classList.toggle('maia', m);
    if (m && visible) { ensureBoard(); if (!g) cg.set({ fen: 'start', orientation: S.pl.color === 'black' ? 'black' : 'white', lastMove: undefined }); look(); cg.redrawAll(); render(); renderHist(); }
  }

  // -------------------------------------------------------------- wire ---
  $('pl-new').onclick = start;
  $('pl-moves').onclick = (e) => { const m = e.target.closest('.m.click'); if (m && an?.active) an.goto(Number(m.dataset.p)); };
  $('pl-resign').onclick = () => { if (g && !g.done) finish(0, 'You resigned'); };
  $('pl-draw').onclick = () => {
    if (!g || g.done || g.thinking) return;
    const w = g.wdl;
    if (w && g.san.length >= DRAW_MIN_PLY && (w.draw >= 0.5 || Math.abs(w.win - w.loss) <= 0.12)) finish(0.5, 'Draw agreed');
    else $('pl-note').textContent = g.san.length < DRAW_MIN_PLY ? 'Maia declines: too early for a draw.' : 'Maia declines the draw.';
  };
  $('pl-peek').onclick = () => {
    if (!g || g.done || g.view === 'board') return;
    g.peeking = !g.peeking;
    if (g.peeking) g.peeks++;
    sync(lastMove()); render();
  };
  $('pl-copy').onclick = async () => {
    if (!g?.pgn) return;
    try { await navigator.clipboard.writeText(g.pgn); $('pl-note').textContent = 'PGN copied. To analyse it, paste it at lichess.org/paste.'; }
    catch { $('pl-note').innerHTML = `<textarea class="pgn-box" readonly rows="6">${esc(g.pgn)}</textarea>`; $('pl-note').querySelector('textarea').select(); }
  };
  $('pl-move-form').onsubmit = (e) => { e.preventDefault(); typed($('pl-move').value); };
  $('pl-color').onclick = (e) => { const b = e.target.closest('button[data-v]'); if (b) { S.pl.color = b.dataset.v; ctx.save(); render(); } };
  $('pl-arrow').onchange = (e) => { S.oppArrow = e.target.checked; ctx.save(); sync(g && lastMove()); };
  $('pl-view').onclick = (e) => { const b = e.target.closest('button[data-v]'); if (b && !(g && !g.done)) { S.pl.view = b.dataset.v; ctx.save(); render(); } };
  for (const [id, k] of [['pl-lm-mate', 'lmMate'], ['pl-lm-check', 'lmCheck'], ['pl-lm-take', 'lmTake']]) {
    $(id).onchange = (e) => { S.pl[k] = e.target.checked; ctx.save(); renderLegal(); };
  }
  $('pl-legal').onclick = (e) => {
    const b = e.target.closest('button[data-i]'), m = b && legalNow[Number(b.dataset.i)];
    if (m) play({ from: m.from, to: m.to, promotion: m.promotion });
  };
  $('pl-mode').onclick = (e) => { const b = e.target.closest('button[data-v]'); if (b) { S.pl.mode = b.dataset.v; ctx.save(); render(); } };
  $('pl-tc').onclick = (e) => { const b = e.target.closest('button[data-v]'); if (b && !(g && !g.done)) { S.pl.tc = b.dataset.v; ctx.save(); render(); } };
  $('pl-elo').onchange = (e) => { S.pl.elo = e.target.value === 'auto' ? 'auto' : Number(e.target.value); ctx.save(); render(); };
  document.addEventListener('keydown', (e) => {
    if (!visible || section() !== 'maia' || !g || g.done || g.view === 'moves') return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (/^[a-hKQRBNOo0-8xX=]$/.test(e.key)) $('pl-move').focus();
  });
  // Settings → hide ratings switched on or off: the names, the history and the result again
  document.addEventListener('vc:ratings', () => {
    render(); renderHist();
    if (g?.done && g.results) $('pl-result').textContent = ratingsOff() ? g.results.plain : g.results.text;
  });
  render();

  return {
    show() { visible = true; renderSection(); },
    renderSettings() { render(); renderHist(); },
    hide() { visible = false; },
    /** Does the Games tab show the board column now? (main.js: the "noboard" layout otherwise) */
    hasBoard: () => boardShown(),
    get state() { return g; },
  };
}
