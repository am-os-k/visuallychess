// More → Memorisation: famous miniatures (public/games.json) and games you add yourself, learnt
// by heart. Browse a game move by move, then play it From memory: from the start position you make
// every move of the game, for both sides; after three wrong tries the game move is shown. A run
// without a mistake is a perfect run. A game's first perfect run moves it from "Games to learn" up
// to "Memorised", which counts its perfect runs (also in Stats).
// Progress, as logs (entries with u and t), so older app builds and the sync server carry them
// along without knowing them (progress-model.js: no MODEL change):
//   memo[]     finished runs { u, t, g: game id, m: mistakes (shown moves included), s: moves shown, n: plies }
//   mygames[]  games you added { u, t, w, b, ev, y, r, e, mv: "e4 e5 …", fen?, ti? }, game id "u:" + u.
//              Removing one puts its u in del[], so it is removed on every device.
import { makeBoard } from './board.js';
import { Chess } from 'chess.js';
import { newId } from './progress-model.js';
import { createAnalysis, addStoredEvals } from './analysis.js';
import { $, esc, dests } from './util.js';
import { played } from './counter.js';
import { interpret } from './notation.js';
import { splitGames, readGame, sortInput, fetchLichess, isFen, gameKey, START_FEN } from './pgn.js';

const TRIES = 3;
const MAX_MINE = 500;       // games you can add in all (each is stored with your progress: ~0.5 KB, so
                            // 500 games take ~5% of the ~5 MB a browser gives the app, see main.js save())
const CHECK_NOW = 60;       // a paste with up to this many games is checked at once; larger ones when added
const SHOW_ROWS = 300;      // rows in the "found" list (search to see others)
// The claude.ai preview runs the app in a frame that may not talk to other sites (as with the
// Lichess login): there a Lichess link can't be read, so say so instead of "are you online?".
const PREVIEW = typeof window !== 'undefined' && window.top !== window.self;
const PREVIEW_NOTE = 'Lichess links work on the website itself, not in this preview. On Lichess, copy the game\u2019s PGN and paste it here.';
const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;
// Stockfish's evaluations of the built-in games (tools/memo_evals.mjs, build.mjs names the file),
// fetched the first time a game is shown with Stockfish on, so its moves need no search
const EVALS_FILE = typeof __MEMO_EVALS__ !== 'undefined' ? __MEMO_EVALS__ : '';
let evals = null;
const loadEvals = () => (evals ||= !EVALS_FILE ? Promise.resolve()
  : fetch(EVALS_FILE).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status))))).then((d) => addStoredEvals(d.d))
    .catch(() => { evals = null; }));   // offline before it was stored: the live engine, and try again next time

export const moveCount = (g) => Math.ceil(g.moves.length / 2);
export const gameName = (g) => (g.white && g.black ? `${g.white} – ${g.black}` : g.title || g.white || g.black || `Game of ${plural(moveCount(g), 'move')}`);
export function endText(g) {
  if (g.ending === 'mate') return 'checkmate';
  if (g.ending === 'draw' || g.result === '1/2-1/2') return 'draw';
  if (g.ending === 'resign') return `${g.result === '1-0' ? 'Black' : 'White'} resigned`;
  return g.result === '1-0' ? 'White won' : g.result === '0-1' ? 'Black won' : 'no result';
}
/** Per game id: { perfect, runs, best (fewest mistakes), last }. */
export function memoScores(p) {
  const m = new Map();
  for (const r of p.memo || []) {
    if (!r || typeof r.g !== 'string') continue;
    const s = m.get(r.g) || { perfect: 0, runs: 0, best: null, last: 0 };
    s.runs++; if (r.m === 0) s.perfect++;
    if (s.best == null || r.m < s.best) s.best = r.m;
    s.last = Math.max(s.last, r.t || 0);
    m.set(r.g, s);
  }
  return m;
}

export function initMemo(ctx) {
  // ctx: { settings, save(), progress (getter), saveProgress(), boardLook(el), layout() }
  let CUR = null, loading = null;
  let view = 'list', cg = null, game = null, mode = 'browse', ply = 0, auto = null, visible = false;
  let pr = null;                        // From memory: the run in progress
  let browseAn = null, memAn = null, memK = null;
  let found = null, readSeq = 0, flash = '', armed = false;

  function load() {
    if (CUR) return Promise.resolve(CUR);
    loading ||= fetch('games.json').then((r) => r.json()).then((d) => (CUR = d.games)).catch(() => { loading = null; return []; });   // offline before the app was stored: try again next time
    return loading;
  }
  const mineEntries = () => (ctx.progress.mygames || []).filter((x) => x && typeof x.mv === 'string' && typeof x.u === 'string');
  const fromEntry = (x) => ({ id: `u:${x.u}`, u: x.u, mine: true, white: x.w || '', black: x.b || '', title: x.ti || '', event: x.ev || '',
    year: x.y || '', result: x.r || '', ending: x.e || '', moves: x.mv.split(' ').filter(Boolean), ...(x.fen ? { fen: x.fen } : {}) });
  const byLength = (a, b) => a.moves.length - b.moves.length || gameName(a).localeCompare(gameName(b));
  const allGames = () => [...(CUR || []), ...mineEntries().map(fromEntry)].sort(byLength);

  // ------------------------------------------------------------ views ---
  function setView(v) {
    view = v;
    $('mm-listbox').hidden = v !== 'list'; $('mm-add').hidden = v !== 'add'; $('gm-play').hidden = v !== 'game';
    ctx.layout?.();
    if (v === 'game') { ensureBoard(); cg.redrawAll(); }
  }

  // ------------------------------------------------------------- list ---
  async function renderList() {
    await load();
    const S = memoScores(ctx.progress), gs = allGames();
    const done = (g) => (S.get(g.id)?.perfect || 0) > 0;
    const mem = gs.filter(done), learn = gs.filter((g) => !done(g));
    const row = (g) => {
      const s = S.get(g.id);
      const status = done(g) ? `<span class="ok">✓</span> ${plural(s.perfect, 'perfect run')}`
        : s ? `best so far: ${plural(s.best, 'mistake')}` : '';
      return `<button type="button" class="gm-row" data-id="${esc(g.id)}"><span><b>${esc(gameName(g))}</b>${g.year ? ` <small class="muted">${esc(g.year)}</small>` : ''}${g.mine ? ' <span class="tag">added</span>' : ''}</span>`
        + `<span class="muted small">${[plural(moveCount(g), 'move'), endText(g), status].filter(Boolean).join(' · ')}</span></button>`;
    };
    $('mm-mine-box').hidden = !mem.length;
    $('mm-mine-n').textContent = mem.length ? `${mem.length}` : '';
    $('mm-mine').innerHTML = mem.map(row).join('');
    $('mm-learn').innerHTML = `<button type="button" class="gm-row mm-addrow" id="mm-addbtn"><span><b>+ Add a game</b></span><span class="muted small">PGN, moves or a Lichess link</span></button>`
      + learn.map(row).join('') + (learn.length ? '' : '<p class="muted small mm-empty">Every game in the list is memorised. Add another one!</p>');
    const f = $('mm-flash'); f.textContent = flash; f.hidden = !flash; flash = '';
  }

  // ------------------------------------------------------------ board ---
  function ensureBoard() {
    if (cg) return;
    cg = makeBoard($('gm-board'), {
      animation: { enabled: true, duration: 180 }, highlight: { lastMove: true, check: true },
      movable: { free: false, showDests: false, events: { after: onMemoryMove } },
      draggable: { enabled: true }, premovable: { enabled: false }, drawable: { enabled: true, visible: true },
    });
    ctx.boardLook($('gm-board'));
    browseAn = createAnalysis({ cg, box: $('gm-an-browse'), settings: ctx.settings, save: ctx.save, navEl: $('gm-ctrl'), ahead: true, stored: loadEvals,
      onView: ({ k, inLine }) => { ply = k; renderBrowse(inLine); } });
    memAn = createAnalysis({ cg, box: $('gm-an-mem'), settings: ctx.settings, save: ctx.save, nav: true, keys: true, ahead: true, stored: loadEvals,
      onView: ({ k }) => { memK = k; if (pr) renderMemory($('gm-pfeed').textContent, $('gm-pfeed').className.replace('feedback', '').trim()); } });
  }
  const closeAnalysis = () => { browseAn?.close(); memAn?.close(); memK = null; };
  const startFen = () => game.fen || START_FEN;
  const orientation = () => (game.result === '0-1' ? 'black' : 'white');   // from the winner's side
  const positions = (g) => {
    const c = new Chess(g.fen || START_FEN), out = [{ fen: c.fen(), turn: c.turn() }];
    for (const s of g.moves) { const m = c.move(s); out.push({ fen: c.fen(), from: m.from, to: m.to, san: m.san, check: c.inCheck(), turn: c.turn() }); }
    return out;
  };
  function show(p, movable) {
    const pos = game.pos[p];
    const turn = pos.turn === 'b' ? 'black' : 'white';
    cg.set({ fen: pos.fen, lastMove: pos.from ? [pos.from, pos.to] : undefined, check: pos.check ? turn : false,
      turnColor: turn, movable: movable ? { color: turn, dests: dests(new Chess(pos.fen)) } : { color: undefined, dests: new Map() } });
    cg.setAutoShapes([]);
  }

  // ----------------------------------------------------------- a game ---
  function open(id, m = 'browse') {
    const g = allGames().find((x) => x.id === id);
    if (!g) return;
    stopAuto(); closeAnalysis(); armed = false;
    game = g;
    game.pos = positions(game);
    setView('game');
    cg.set({ orientation: orientation() });
    $('gm-title').textContent = gameName(game);
    $('gm-sub').textContent = [[game.event, game.year].filter(Boolean).join(', '), game.result.replace('-', '–').replace('1/2–1/2', '½–½'),
      plural(moveCount(game), 'move'), endText(game)].filter(Boolean).join(' · ');
    $('gm-own').hidden = !game.mine; $('gm-remove').textContent = 'Remove this game';
    setMode(m);
  }
  function setMode(m) {
    stopAuto(); closeAnalysis();
    mode = m;
    for (const b of document.querySelectorAll('#gm-mode button')) b.setAttribute('aria-pressed', String(b.dataset.v === m));
    $('gm-browse').hidden = m !== 'browse'; $('gm-memory').hidden = m !== 'memory';
    if (m === 'browse') { pr = null; ply = 0; browseAn.open({ startFen: startFen(), sans: game.moves, k: 0, orientation: orientation() }); } else startMemory();
    renderStat();
  }
  function renderStat() {
    const s = memoScores(ctx.progress).get(game.id);
    $('gm-stat').textContent = s?.perfect ? `Memorised: ${plural(s.perfect, 'perfect run')}.`
      : s ? `Best run so far: ${plural(s.best, 'mistake')}.` : '';
  }
  const goto = (p) => browseAn.goto(p);
  function renderBrowse(inLine = false) {
    renderMoves($('gm-moves'), game.moves.length, (i) => (i + 1 === ply ? 'cur' : ''), true);
    $('gm-pos').textContent = inLine ? `Your line from move ${Math.floor(ply / 2) + 1}`
      : `${ply} / ${game.moves.length}` + (ply === game.moves.length ? ` · ${endText(game).replace(/^./, (c) => c.toUpperCase())}` : '');
  }
  function renderMoves(el, upto, cls, clickable) {
    const black = game.pos[0].turn === 'b', first = black ? 1 : 0;   // a start position with Black to move
    let html = black && upto ? `<li><span class="n">1…</span><span></span>${cell(0)}</li>` : '';
    function cell(k) { return k < upto ? `<span class="m ${clickable ? 'click' : ''} ${cls(k)}" data-p="${k + 1}">${esc(game.moves[k])}</span>` : '<span></span>'; }
    for (let i = first; i < upto; i += 2) html += `<li><span class="n">${(i + (black ? 1 : 0)) / 2 + 1}.</span>${cell(i)}${cell(i + 1)}</li>`;
    el.innerHTML = html;
    // keep the current move visible inside the list (never scroll the page itself)
    const cur = el.querySelector('.cur') || (clickable ? null : [...el.querySelectorAll('.m')].pop());
    if (cur && el.scrollHeight > el.clientHeight) {
      const top = cur.offsetTop - el.offsetTop;
      if (top < el.scrollTop || top > el.scrollTop + el.clientHeight - cur.offsetHeight) el.scrollTop = top - el.clientHeight / 2;
    }
  }
  function toggleAuto() {
    if (auto) { stopAuto(); return; }
    if (ply >= game.moves.length) goto(0);
    $('gm-auto').textContent = '⏸';
    auto = setInterval(() => { if (ply >= game.moves.length) stopAuto(); else goto(ply + 1); }, 1400);
  }
  function stopAuto() { clearInterval(auto); auto = null; const b = $('gm-auto'); if (b) b.textContent = '▶︎ Play'; }

  // ------------------------------------------------------ from memory ---
  function startMemory() {
    closeAnalysis();
    pr = { ply: 0, here: 0, mistakes: 0, helped: 0, done: false, helpedAt: new Set() };
    show(0, true);
    renderMemory('');
    $('gm-move').value = ''; $('gm-note').textContent = '';
    if (!ctx.settings.keypad && matchMedia('(pointer: fine)').matches) $('gm-move').focus({ preventScroll: true });
  }
  // A typed move: typos, illegal and unclear moves only get a note; a legal move that isn't the
  // game move is a mistake, as on the board.
  function typed(text) {
    if (view !== 'game' || mode !== 'memory' || !pr || pr.done || pr.here >= TRIES || !text.trim()) return;
    const note = (t) => { $('gm-note').textContent = t; $('gm-move').select(); };
    const { syntax, cands, needPiece } = interpret(new Chess(game.pos[pr.ply].fen), text);
    if (!syntax) { note('Write moves like Nf3, exd5, e8=Q or O-O.'); return; }
    if (needPiece) { note(`Which piece? Add it: ${needPiece}=Q, =N, =R or =B.`); return; }
    if (!cands.length) { note(`${text.trim()} isn't legal here.`); return; }
    if (cands.length > 1) { note(`${text.trim()} could be ${cands.map((m) => m.san).join(' or ')}.`); return; }
    $('gm-move').value = ''; $('gm-note').textContent = '';
    onMemoryMove(cands[0].from, cands[0].to, cands[0].promotion);
  }
  function onMemoryMove(from, to, promotion) {
    if (view !== 'game' || mode !== 'memory' || !pr || pr.done) return;
    const c = new Chess(game.pos[pr.ply].fen);
    const expected = c.move(game.moves[pr.ply]);
    // on the board a pawn reaching the last rank is taken as the game's promotion
    if (expected.from === from && expected.to === to && (!promotion || !expected.promotion || promotion === expected.promotion)) { advance(false); return; }
    pr.here++; pr.mistakes++;
    if (pr.here >= TRIES) {
      pr.helpedAt.add(pr.ply); pr.helped++;
      renderMemory(`The game move was ${expected.san}.`, 'bad');
      show(pr.ply, false);
      cg.setAutoShapes([{ orig: expected.from, dest: expected.to, brush: 'green' }]);
      const at = pr;
      setTimeout(() => { if (pr === at && !pr.done) advance(true); }, 900);
      return;
    }
    show(pr.ply, true);
    renderMemory(`Not the game move (${pr.here}/${TRIES}).`, 'bad');
  }
  function advance(helped) {
    pr.ply++; pr.here = 0;
    if (pr.ply >= game.moves.length) { finishMemory(); return; }
    show(pr.ply, true);
    renderMemory(helped ? '' : '✓', helped ? '' : 'good');
  }
  function showMove() {
    if (!pr || pr.done || pr.here >= TRIES) return;
    pr.here = TRIES - 1;
    onMemoryMove('', '');   // counts as the last try, then plays the move
  }
  function finishMemory() {
    pr.done = true;
    show(game.moves.length, false);
    const before = memoScores(ctx.progress).get(game.id)?.perfect || 0;
    const now = Date.now();
    (ctx.progress.memo ||= []).push({ u: newId(now), t: now, g: game.id, m: pr.mistakes, s: pr.helped, n: game.moves.length });
    ctx.saveProgress();
    played('memo', null, pr.mistakes === 0);
    const perfect = pr.mistakes === 0;
    renderMemory(perfect ? (before ? `Perfect again: ${plural(before + 1, 'perfect run')} of this game.` : 'Perfect: the whole game from memory! It is now in your memorised games.')
      : `Done: ${plural(pr.mistakes, 'mistake')}, ${plural(pr.helped, 'move')} shown. Only a run without mistakes counts as memorised.`, perfect ? 'good' : '');
    renderStat();
    // look back: step through, try other moves, Stockfish on request
    memAn.open({ startFen: startFen(), sans: game.moves, k: game.moves.length, orientation: orientation() });
  }
  function renderMemory(msg, cls = '') {
    const n = pr.ply, white = game.pos[n]?.turn !== 'b';
    const moveNo = Math.floor((n + (game.pos[0].turn === 'b' ? 1 : 0)) / 2) + 1;
    $('gm-pstatus').textContent = pr.done ? `Finished · ${endText(game).replace(/^./, (c) => c.toUpperCase())}` : `Move ${moveNo}: play ${white ? 'White' : 'Black'}'s move`;
    const f = $('gm-pfeed'); f.textContent = msg; f.className = 'feedback ' + cls;
    $('gm-pscore').textContent = pr.done ? '' : `${plural(pr.mistakes, 'mistake')} · ${pr.helped} shown`;
    renderMoves($('gm-pmoves'), pr.ply, (i) => (pr.helpedAt.has(i) ? 'shown' : 'mine') + (pr.done && memK === i + 1 ? ' cur' : ''), pr.done);
    $('gm-showmove').hidden = pr.done;
    $('gm-move-form').hidden = pr.done;
    if (pr.done) { $('gm-note').textContent = ''; $('gm-keypad').hidden = true; } else $('gm-keypad').hidden = !ctx.settings.keypad;
    $('gm-tolist').hidden = !pr.done;
  }

  // -------------------------------------------------------- add games ---
  function openAdd() {
    found = null; readSeq++;
    $('mm-in').value = ''; $('mm-file').value = '';
    renderFound();
    setView('add');
    $('mm-in').focus({ preventScroll: true });
  }
  async function read(text) {
    const seq = ++readSeq;
    const inp = sortInput(text), notes = [...inp.notes];
    let pgn = inp.text;
    if (isFen(pgn)) { notes.push('That is a position (FEN), not a game. Paste the moves of the game.'); pgn = ''; }
    if (!pgn.trim() && !inp.links.length) { found = notes.length ? { items: [], notes } : null; renderFound(); return; }
    if (inp.links.length) {
      found = { items: [], notes, busy: inp.links.length > 1 ? `Reading ${inp.links.length} links from Lichess…` : `Reading the ${inp.links[0].what} from Lichess…` };
      renderFound();
      for (const l of inp.links.slice(0, 10)) {
        try { pgn += `\n\n${await fetchLichess(l)}`; } catch (e) { notes.push(e.offline && PREVIEW ? PREVIEW_NOTE : e.message); }
        if (seq !== readSeq) return;
      }
      if (inp.links.length > 10) notes.push('Only the first 10 links were read.');
    }
    const keys = new Set(allGames().map(gameKey));
    const items = splitGames(pgn).map((raw) => ({ raw, info: null, pick: false }));
    for (const it of items) {
      if (items.length <= CHECK_NOW) it.info = readGame(it.raw);
      it.dup = !!it.info && !it.info.error && keys.has(gameKey(it.info));
      it.pick = items.length <= CHECK_NOW && !it.info.error && !it.dup;
    }
    found = { items, notes, q: '' };
    renderFound();
  }
  const tagName = (raw) => {
    const T = raw.tags, k = (v) => (v && !/^\?*$/.test(v) ? v : '');
    return k(T.White) && k(T.Black) ? `${k(T.White)} – ${k(T.Black)}` : k(T.ChapterName) || k(T.Event) || k(T.White) || k(T.Black) || '';
  };
  function itemText(it, i) {
    const g = it.info && !it.info.error ? it.info : null;
    const name = g ? gameName(g) : tagName(it.raw) || `Game ${i + 1}`;
    const year = g ? g.year : (it.raw.tags.Date || '').slice(0, 4).replace(/\?/g, '');
    const sub = it.info?.error ? `<span class="bad">can't be used: ${esc(it.info.error)}</span>`
      : it.dup ? 'already in your list'
        : g ? [plural(moveCount(g), 'move'), endText(g)].join(' · ') : `about ${plural(Math.ceil(it.raw.toks.length / 2), 'move')}`;
    return { name, year, sub, search: `${name} ${year} ${it.raw.tags.Event || ''}`.toLowerCase() };
  }
  function renderFound() {
    const box = $('mm-found');
    if (!found) { box.innerHTML = ''; return; }
    const notes = found.notes.map((n) => `<p class="feedback bad">${esc(n)}</p>`).join('');
    if (found.busy) { box.innerHTML = `${notes}<p class="muted">${esc(found.busy)}</p>`; return; }
    const items = found.items;
    if (!items.length) { box.innerHTML = notes || '<p class="muted">No game found in that.</p>'; return; }
    const one = items.length === 1;
    const rows = [];
    let shown = 0;
    items.forEach((it, i) => {
      const t = itemText(it, i);
      if (found.q && !t.search.includes(found.q)) return;
      if (++shown > SHOW_ROWS) return;
      const off = !!it.info?.error || it.dup;
      rows.push(`<label class="mm-pick${off ? ' off' : ''}"><input type="checkbox" data-i="${i}"${it.pick ? ' checked' : ''}${off ? ' disabled' : ''}>`
        + `<span><b>${esc(t.name)}</b>${t.year ? ` <small class="muted">${esc(t.year)}</small>` : ''}<br><span class="muted small">${t.sub}</span></span></label>`);
    });
    const n = items.filter((x) => x.pick).length;
    const named = one && items[0].info && !items[0].info.error && !items[0].info.white && !items[0].info.black;
    box.innerHTML = notes
      + `<p class="mm-found-head"><b>${one ? 'Found a game' : `Found ${plural(items.length, 'game')}`}</b>${one ? '' : ' <button type="button" class="link" id="mm-all">Select all</button> <button type="button" class="link" id="mm-none">None</button>'}</p>`
      + (items.length > 12 ? `<input type="search" class="text" id="mm-q" placeholder="Search players, event, year" value="${esc(found.q)}" aria-label="Search the games found">` : '')
      + `<div class="mm-picks">${rows.join('')}</div>`
      + (shown > SHOW_ROWS ? `<p class="muted small">Showing ${SHOW_ROWS} of ${shown.toLocaleString()}: search to find others.</p>` : '')
      + (named ? '<label class="row">Name <input type="text" class="text" id="mm-name" placeholder="optional, e.g. My game vs Anna" maxlength="80"></label>' : '')
      + `<div class="actions"><button type="button" class="primary" id="mm-addgo"${n ? '' : ' disabled'}>${n > 1 ? `Add ${plural(n, 'game')}` : 'Add game'}</button></div>`;
    const q = $('mm-q');
    if (q && found.focusQ) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); found.focusQ = false; }
  }
  function addPicked() {
    const picked = found.items.filter((it) => it.pick);
    if (!picked.length) return;
    const p = ctx.progress, keys = new Set(allGames().map(gameKey));
    const room = MAX_MINE - mineEntries().length;
    const name = $('mm-name')?.value.trim() || '';
    const bad = [];
    let added = 0, dup = 0, full = 0;
    for (const it of picked) {
      const g = it.info ||= readGame(it.raw);
      if (g.error) { bad.push(`${tagName(it.raw) || 'a game'} (${g.error})`); continue; }
      if (keys.has(gameKey(g))) { dup++; continue; }
      if (added >= room) { full++; continue; }
      keys.add(gameKey(g));
      const now = Date.now(), e = { u: newId(now), t: now, mv: g.moves.join(' ') };
      for (const [k, v] of [['w', g.white], ['b', g.black], ['ev', g.event], ['y', g.year], ['r', g.result], ['e', g.ending], ['fen', g.fen], ['ti', name || g.title]]) if (v) e[k] = v;
      (p.mygames ||= []).push(e);
      added++;
    }
    if (added) ctx.saveProgress();
    const msg = [added && `Added ${plural(added, 'game')}.`, dup && `${plural(dup, 'game')} already in your list.`,
      full && `${plural(full, 'game')} not added: the list is full (${MAX_MINE.toLocaleString()} games of your own).`,
      bad.length && `Not added: ${bad.slice(0, 3).join('; ')}${bad.length > 3 ? ` and ${bad.length - 3} more` : ''}.`].filter(Boolean).join(' ');
    if (!added) { found.notes = [msg]; renderFound(); return; }
    flash = msg;
    setView('list'); renderList();
  }
  async function readFiles(files) {
    const list = [...files].slice(0, 20);
    if (!list.length) return;
    let text = '';
    for (const f of list) { try { text += `\n\n${await f.text()}`; } catch { /* unreadable file */ } }
    $('mm-in').value = list.length === 1 ? `(${list[0].name})` : `(${list.length} files)`;
    read(text);
  }
  function removeGame() {
    if (!game?.mine) return;
    if (!armed) { armed = true; $('gm-remove').textContent = 'Tap again to remove it'; setTimeout(() => { armed = false; if ($('gm-remove')) $('gm-remove').textContent = 'Remove this game'; }, 4000); return; }
    const p = ctx.progress, u = game.u;
    p.mygames = (p.mygames || []).filter((x) => x.u !== u);
    if (!p.mygames.length) delete p.mygames;
    (p.del ||= []).push(u);
    ctx.saveProgress();
    flash = `Removed ${gameName(game)}.`;
    back();
  }

  // ------------------------------------------------------------- wire ---
  function back() { stopAuto(); closeAnalysis(); game = null; pr = null; armed = false; setView('list'); renderList(); }
  $('mm-learn').onclick = (e) => { if (e.target.closest('#mm-addbtn')) { openAdd(); return; } const b = e.target.closest('.gm-row'); if (b) open(b.dataset.id); };
  $('mm-mine').onclick = (e) => { const b = e.target.closest('.gm-row'); if (b) open(b.dataset.id, 'memory'); };
  $('mm-add-back').onclick = () => { readSeq++; setView('list'); renderList(); };
  let typing = null;
  $('mm-in').oninput = () => { clearTimeout(typing); const t = $('mm-in').value; typing = setTimeout(() => read(t), 350); };
  $('mm-file').onchange = (e) => readFiles(e.target.files);
  $('mm-in').addEventListener('dragover', (e) => { e.preventDefault(); });
  $('mm-in').addEventListener('drop', (e) => { if (e.dataTransfer?.files?.length) { e.preventDefault(); readFiles(e.dataTransfer.files); } });
  $('mm-found').onclick = (e) => {
    if (e.target.id === 'mm-addgo') { addPicked(); return; }
    if (e.target.id === 'mm-all' || e.target.id === 'mm-none') {
      const on = e.target.id === 'mm-all';
      for (const it of found.items) {
        if (on && found.q && !itemText(it, found.items.indexOf(it)).search.includes(found.q)) continue;
        if (on && !it.info && found.items.length <= CHECK_NOW) it.info = readGame(it.raw);
        it.pick = on && !it.info?.error && !it.dup;
      }
      renderFound();
    }
  };
  $('mm-found').onchange = (e) => {
    const i = e.target.dataset?.i; if (i == null) return;
    found.items[Number(i)].pick = e.target.checked;
    const n = found.items.filter((x) => x.pick).length, b = $('mm-addgo');
    b.disabled = !n; b.textContent = n > 1 ? `Add ${plural(n, 'game')}` : 'Add game';
  };
  $('mm-found').oninput = (e) => { if (e.target.id === 'mm-q') { found.q = e.target.value.trim().toLowerCase(); found.focusQ = true; renderFound(); } };
  $('gm-mode').onclick = (e) => { const b = e.target.closest('button'); if (b) setMode(b.dataset.v); };
  $('gm-back').onclick = back;
  $('gm-tolist').onclick = back;
  $('gm-first').onclick = () => goto(0);
  $('gm-prev').onclick = () => { stopAuto(); browseAn.prev(); };
  $('gm-next').onclick = () => { stopAuto(); browseAn.next(); };
  $('gm-last').onclick = () => goto(game.moves.length);
  $('gm-auto').onclick = toggleAuto;
  $('gm-moves').onclick = (e) => { const m = e.target.closest('.m.click'); if (m) { stopAuto(); goto(Number(m.dataset.p)); } };
  $('gm-restart').onclick = startMemory;
  $('gm-pmoves').onclick = (e) => { const m = e.target.closest('.m.click'); if (m && memAn?.active) memAn.goto(Number(m.dataset.p)); };
  $('gm-showmove').onclick = showMove;
  $('gm-remove').onclick = removeGame;
  $('gm-move-form').onsubmit = (e) => { e.preventDefault(); typed($('gm-move').value); };
  document.addEventListener('keydown', (e) => {
    if (!visible || view !== 'game' || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (mode === 'memory') { if (pr && !pr.done && /^[a-hKQRBNOo0-8xX=]$/.test(e.key)) $('gm-move').focus(); return; }
    if (e.key === 'ArrowRight') { e.preventDefault(); stopAuto(); browseAn.next(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); stopAuto(); browseAn.prev(); }
    else if (e.key === ' ') { e.preventDefault(); toggleAuto(); }
  });

  return {
    show() { visible = true; if (view === 'list') renderList(); else if (view === 'game') { ensureBoard(); cg.redrawAll(); } },
    hide() { visible = false; stopAuto(); },
    hasBoard: () => view === 'game',
    /** Stats → Memorised games: shown once a game has a perfect run. */
    async renderStats(box, body) {
      await load();
      const S = memoScores(ctx.progress);
      const gs = allGames().filter((g) => (S.get(g.id)?.perfect || 0) > 0)
        .sort((a, b) => S.get(b.id).perfect - S.get(a.id).perfect || byLength(a, b));
      box.hidden = !gs.length;
      body.innerHTML = gs.map((g) => `<tr><td>${esc(gameName(g))}${g.year ? ` <small class="muted">${esc(g.year)}</small>` : ''}</td><td>${moveCount(g)}</td><td>${S.get(g.id).perfect}</td></tr>`).join('');
    },
    get state() { return { view, game, mode, ply, pr, found }; },
  };
}
