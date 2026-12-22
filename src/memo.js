// Memorisation: famous miniatures (public/games.json) and games you add yourself, learnt by heart,
// in folders. The folder "Memorisation" has the built-in games; you can make more folders (not inside
// each other) and fill one with a whole Lichess study. Games can be added to every folder. Browse a game move by move, then play it From memory: from the start position you make
// every move of the game, for both sides; after three wrong tries the game move is shown. A run
// without a mistake is a perfect run. A game's first perfect run moves it from its folder's "Games to
// learn" up to "Memorised games", which counts its perfect runs (also in Stats).
// Progress, as logs (entries with u and t), so older app builds and the sync server carry them
// along without knowing them (progress-model.js: no MODEL change):
//   memo[]     finished runs { u, t, g: game id, m: mistakes (shown moves included), s: moves shown, n: plies }
//   mygames[]  games you added { u, t, w, b, ev, y, r, e, mv: "e4 e5 …", fen?, ti?, f? }, game id "u:" + u.
//              f: its folder (none, or a folder that isn't there: the Memorisation folder, so app
//              builds from before the folders and their games go together both ways).
//              Removing one puts its u in del[], so it is removed on every device.
//   folders[]  your folders { u, t, f: folder id, n: name }; renaming one adds an entry, the latest
//              counts. Deleting one puts its id in del[]: that removes its entries and its games
//              (progress-model.js mergeProgress), without listing each game.
import { makeBoard } from './board.js';
import { Chess } from 'chess.js';
import { newId } from './progress-model.js';
import { createAnalysis, addStoredEvals } from './analysis.js';
import { $, esc, dests } from './util.js';
import { played } from './counter.js';
import { interpret } from './notation.js';
import { splitGames, readGame, sortInput, fetchLichess, isFen, gameKey, commonName, START_FEN } from './pgn.js';

const TRIES = 3;
const MAX_MINE = 1000;      // games you can add in all folders together (each is stored with your progress:
                            // ~0.5 KB, so 1,000 games take ~10% of the ~5 MB a browser gives the app, see
                            // main.js save(), and ~0.5 MB of the sync server's storage)
const MAX_FOLDERS = 50;
const MAIN = 'main';        // the folder with the built-in games, named Memorisation
const CHECK_NOW = 64;       // a paste with up to this many games (a full Lichess study) is checked at once; larger ones when added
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
/** Your folders, oldest first: [{ id, name }]. */
export function foldersOf(p) {
  const m = new Map();
  for (const x of p.folders || []) {
    if (!x || typeof x.f !== 'string' || typeof x.n !== 'string') continue;
    const c = m.get(x.f);
    if (!c) m.set(x.f, { id: x.f, name: x.n, t: x.t, u: x.u, born: x.t });
    else { c.born = Math.min(c.born, x.t); if (x.t > c.t || (x.t === c.t && x.u > c.u)) Object.assign(c, { name: x.n, t: x.t, u: x.u }); }
  }
  return [...m.values()].sort((a, b) => a.born - b.born || (a.id < b.id ? -1 : 1)).map(({ id, name }) => ({ id, name }));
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
  let view = 'folders', folder = MAIN;   // folder: the one that is open (in the views list, add and game)
  let cg = null, game = null, mode = 'browse', ply = 0, auto = null, visible = false;
  let pr = null;                        // From memory: the run in progress
  let browseAn = null, memAn = null, memK = null;
  let found = null, readSeq = 0, flash = '', armed = false, adding = false;
  let making = false, named = false;    // Add: making a new folder; its name was typed (not filled in here)

  function load() {
    if (CUR) return Promise.resolve(CUR);
    loading ||= fetch('games.json').then((r) => r.json()).then((d) => (CUR = d.games)).catch(() => { loading = null; return []; });   // offline before the app was stored: try again next time
    return loading;
  }
  const mineEntries = () => (ctx.progress.mygames || []).filter((x) => x && typeof x.mv === 'string' && typeof x.u === 'string');
  const fromEntry = (x) => ({ id: `u:${x.u}`, u: x.u, mine: true, t: x.t, folder: x.f, white: x.w || '', black: x.b || '', title: x.ti || '', event: x.ev || '',
    year: x.y || '', result: x.r || '', ending: x.e || '', moves: x.mv.split(' ').filter(Boolean), ...(x.fen ? { fen: x.fen } : {}) });
  const byLength = (a, b) => a.moves.length - b.moves.length || gameName(a).localeCompare(gameName(b));
  // every game with its folder; one whose folder isn't there (deleted elsewhere, made by a newer app) is in Memorisation
  function allGames() {
    const ids = new Set(foldersOf(ctx.progress).map((f) => f.id));
    return [...(CUR || []).map((g) => ({ ...g, folder: MAIN })), ...mineEntries().map(fromEntry).map((g) => (ids.has(g.folder) ? g : { ...g, folder: MAIN }))].sort(byLength);
  }
  const gamesIn = (id) => allGames().filter((g) => g.folder === id);
  // The Memorisation folder goes by length, shortest first. Your own folders keep the order in which their
  // games were added (a study: its chapters), unless you pick By length for a folder (settings.mmLength: ids).
  const lengthOrder = (id) => id === MAIN || !!ctx.settings.mmLength?.includes(id);
  function setOrder(byLen) {
    const rest = (ctx.settings.mmLength || []).filter((id) => id !== folder && folderName(id));   // (deleted folders go)
    ctx.settings.mmLength = byLen ? [...rest, folder] : rest;
    ctx.save();
    renderList();
  }
  const folderList = () => [{ id: MAIN, name: 'Memorisation' }, ...foldersOf(ctx.progress)];
  const folderName = (id) => folderList().find((f) => f.id === id)?.name;

  // ------------------------------------------------------------ views ---
  function setView(v) {
    view = v;
    $('mm-folderbox').hidden = v !== 'folders'; $('mm-listbox').hidden = v !== 'list'; $('mm-add').hidden = v !== 'add'; $('gm-play').hidden = v !== 'game';
    ctx.layout?.();
    if (v === 'game') { ensureBoard(); cg.redrawAll(); }
  }

  const top = () => { if (visible) window.scrollTo(0, 0); };
  // Buttons that ask for a second tap within 4 seconds (delete a folder, remove a game). One at a time:
  // its timer goes when it is used or the page changes, so it can't disarm the next one.
  let armTimer = 0;
  function disarm() { clearTimeout(armTimer); armed = false; $('mm-delete').textContent = 'Delete folder'; $('gm-remove').textContent = 'Remove this game'; }
  function arm(b, text) { disarm(); armed = true; b.textContent = text; armTimer = setTimeout(disarm, 4000); }
  const showFlash = (id) => { const f = $(id); f.textContent = flash; f.hidden = !flash; flash = ''; };

  // ---------------------------------------------------------- folders ---
  const FOLDER_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.8l2.2 2.5h8A1.5 1.5 0 0 1 21 9v8.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/></svg>';
  async function renderFolders() {
    await load();
    const S = memoScores(ctx.progress), gs = allGames();
    $('mm-folders').innerHTML = folderList().map((f) => {
      const mine = gs.filter((g) => g.folder === f.id), mem = mine.filter((g) => S.get(g.id)?.perfect > 0).length;
      return `<button type="button" class="gm-row mm-folder" data-folder="${esc(f.id)}"><span>${FOLDER_ICON}<b>${esc(f.name)}</b></span>`
        + `<span class="muted small">${mine.length ? `${plural(mine.length - mem, 'game')} to learn · ${mem.toLocaleString()} memorised` : 'empty'}</span></button>`;
    }).join('')
      + '<button type="button" class="gm-row mm-addrow" id="mm-newbtn"><span><b>+ New folder</b></span><span class="muted small">for your own games or a whole Lichess study</span></button>';
    showFlash('mm-fflash');
  }
  function openFolders() { setView('folders'); renderFolders(); top(); }
  function openFolder(id) { folder = id; disarm(); setView('list'); renderList(); top(); }
  function renameFolder(name) {
    const n = name.trim();
    $('mm-rename-form').hidden = true;
    if (!n || folder === MAIN || n === folderName(folder)) return;
    // later than the entries there are, also when another device's clock runs ahead
    const now = Math.max(Date.now(), ...ctx.progress.folders.filter((x) => x.f === folder).map((x) => x.t + 1));
    ctx.progress.folders.push({ u: newId(now), t: now, f: folder, n });
    ctx.saveProgress();
    renderList();
  }
  function deleteFolder() {
    if (folder === MAIN) return;
    const p = ctx.progress, id = folder, name = folderName(id), n = gamesIn(id).length;
    if (!armed) {
      arm($('mm-delete'), n ? `Tap again to delete it with its ${plural(n, 'game')}` : 'Tap again to delete it');
      return;
    }
    disarm();
    for (const k of ['folders', 'mygames']) if (p[k]) { p[k] = p[k].filter((x) => x.f !== id); if (!p[k].length) delete p[k]; }
    (p.del ||= []).push(id);
    ctx.saveProgress();
    flash = `Deleted the folder ${name}.`;
    openFolders();
  }

  // ------------------------------------------------------- one folder ---
  async function renderList() {
    await load();
    if (!folderName(folder)) { openFolders(); return; }   // deleted on another device
    const S = memoScores(ctx.progress), gs = gamesIn(folder);
    if (!lengthOrder(folder)) gs.sort((a, b) => a.t - b.t);
    $('mm-order').hidden = folder === MAIN || gs.length < 2;
    for (const b of $('mm-order').querySelectorAll('button')) b.setAttribute('aria-pressed', String((b.dataset.v === 'length') === lengthOrder(folder)));
    const done = (g) => (S.get(g.id)?.perfect || 0) > 0;
    const mem = gs.filter(done), learn = gs.filter((g) => !done(g));
    const row = (g) => {
      const s = S.get(g.id);
      const status = done(g) ? `<span class="ok">✓</span> ${plural(s.perfect, 'perfect run')}`
        : s ? `best so far: ${plural(s.best, 'mistake')}` : '';
      return `<button type="button" class="gm-row" data-id="${esc(g.id)}"><span><b>${esc(gameName(g))}</b>${g.year ? ` <small class="muted">${esc(g.year)}</small>` : ''}${g.mine && folder === MAIN ? ' <span class="tag">added</span>' : ''}</span>`
        + `<span class="muted small">${[plural(moveCount(g), 'move'), endText(g), status].filter(Boolean).join(' · ')}</span></button>`;
    };
    $('mm-fname').textContent = folderName(folder);
    $('mm-own').hidden = folder === MAIN; $('mm-rename-form').hidden = true;
    $('mm-mine-n').textContent = mem.length.toLocaleString();
    $('mm-learn-n').textContent = learn.length.toLocaleString();
    $('mm-mine').innerHTML = mem.map(row).join('') || '<p class="muted small mm-empty">None yet. A game moves here once you play it from memory without a mistake.</p>';
    $('mm-learn').innerHTML = `<button type="button" class="gm-row mm-addrow" id="mm-addbtn"><span><b>+ Add a game</b></span><span class="muted small">PGN, moves or a Lichess link</span></button>`
      + learn.map(row).join('') + (learn.length ? '' : `<p class="muted small mm-empty">${mem.length ? 'Every game in this folder is memorised. Add another one!' : 'No games in this folder yet.'}</p>`);
    showFlash('mm-flash');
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
    stopAuto(); closeAnalysis(); disarm();
    game = g;
    game.pos = positions(game);
    setView('game');
    cg.set({ orientation: orientation() });
    $('gm-title').textContent = gameName(game);
    $('gm-sub').textContent = [[game.event || (game.white && game.black ? game.title : ''), game.year].filter(Boolean).join(', '), game.result.replace('-', '–').replace('1/2–1/2', '½–½'),
      plural(moveCount(game), 'move'), endText(game)].filter(Boolean).join(' · ');
    $('gm-own').hidden = !game.mine;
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
  // newFolder: make a folder (and fill it, if something is pasted); else add to the open one
  function openAdd(newFolder = false) {
    found = null; readSeq++; adding = false;
    making = newFolder; named = false;
    $('mm-add-title').textContent = making ? 'New folder' : folder === MAIN ? 'Add a game' : `Add games to ${folderName(folder)}`;
    $('mm-add-back').textContent = making ? '← Folders' : '← Games';
    $('mm-new').hidden = !making; $('mm-create-acts').hidden = !making; $('mm-newname').value = '';
    $('mm-in').value = ''; $('mm-file').value = '';
    renderFound();
    setView('add'); top();
    $(making ? 'mm-newname' : 'mm-in').focus({ preventScroll: true });
  }
  // Reading a game takes ~10 ms (more on phones): many are read in steps, so the page stays alive.
  // False when something else was asked for meanwhile.
  async function check(items, say) {
    const seq = readSeq;
    let t = performance.now();
    for (let i = 0; i < items.length; i++) {
      items[i].info ||= readGame(items[i].raw);
      if (performance.now() - t < 50 || i === items.length - 1) continue;
      say(`${(i + 1).toLocaleString()} of ${items.length.toLocaleString()}`);
      await new Promise((r) => setTimeout(r));
      if (seq !== readSeq) return false;
      t = performance.now();
    }
    return true;
  }
  async function read(text) {
    const seq = ++readSeq;
    adding = false;
    const inp = sortInput(text), notes = [...inp.notes];
    let pgn = inp.text;
    if (isFen(pgn)) { notes.push('That is a position (FEN), not a game. Paste the moves of the game.'); pgn = ''; }
    if (!pgn.trim() && !inp.links.length) { found = notes.length ? { items: [], notes } : null; renderFound(); return; }
    // a chapter's link: a new folder gets the whole study; when adding games, that is one click away
    let links = inp.links, whole = '';
    if (making) links = sortInput(links.map((l) => l.whole || l.link).join('\n')).links;
    else if (links.length === 1 && links[0].whole) whole = links[0].whole;
    if (links.length) {
      found = { items: [], notes, busy: links.length > 1 ? `Reading ${links.length} links from Lichess…` : `Reading the ${links[0].what} from Lichess…` };
      renderFound();
      for (const l of links.slice(0, 10)) {
        try { pgn += `\n\n${await fetchLichess(l)}`; } catch (e) { notes.push(e.offline && PREVIEW ? PREVIEW_NOTE : e.message); }
        if (seq !== readSeq) return;
      }
      if (links.length > 10) notes.push('Only the first 10 links were read.');
    }
    const items = splitGames(pgn).map((raw) => ({ raw, info: null, pick: false }));
    if (items.length <= CHECK_NOW && !(await check(items, (n) => { found = { items: [], notes, busy: `Reading the games: ${n}…` }; renderFound(); }))) return;
    const keys = keysHere();
    for (const it of items) {
      it.dup = !!it.info && !it.info.error && keys.has(gameKey(it.info));
      if (it.info && !it.info.error) keys.add(gameKey(it.info));   // twice in the paste: the first one
      it.pick = (making || items.length <= CHECK_NOW) && !it.info?.error && !it.dup;   // a new folder: all of them
    }
    if (making && !named) $('mm-newname').value = commonName(items.map((it) => it.raw)).slice(0, 60);
    found = { items, notes, q: '', whole };
    renderFound();
  }
  // the same game may be in several folders (learnt separately), but only once in each
  const keysHere = () => new Set(making ? [] : gamesIn(folder).map(gameKey));
  const room = () => Math.max(0, MAX_MINE - mineEntries().length);
  // the button that adds or creates, and whether everything ticked still fits
  function renderGo() {
    const n = found?.items.filter((x) => x.pick).length || 0, b = $('mm-addgo'), c = $('mm-create');
    if (b) { b.disabled = !n || adding; b.textContent = n > 1 ? `Add ${plural(n, 'game')}` : 'Add game'; }
    c.disabled = !!found?.busy || adding;
    c.textContent = n ? `Create folder with ${plural(n, 'game')}` : 'Create folder';
    const r = room();
    $('mm-room').hidden = n <= r;
    if (n > r) $('mm-room').textContent = `You can have ${MAX_MINE.toLocaleString()} games of your own in all your folders together: ${r ? `only the first ${r.toLocaleString()} of these fit` : 'there is no room for more'}.`;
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
      : it.dup ? (making ? 'in there twice' : 'already in this folder')
        : g ? [plural(moveCount(g), 'move'), endText(g)].join(' · ') : `about ${plural(Math.ceil(it.raw.toks.length / 2), 'move')}`;
    return { name, year, sub, search: `${name} ${year} ${it.raw.tags.Event || ''}`.toLowerCase() };
  }
  function renderFound() {
    const box = $('mm-found');
    renderGo();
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
    const unnamed = one && items[0].info && !items[0].info.error && !items[0].info.white && !items[0].info.black;
    box.innerHTML = notes
      + (found.whole ? '<p class="small">This is one chapter of a study. <button type="button" class="link" id="mm-whole">Get the whole study</button></p>' : '')
      + `<p class="mm-found-head"><b>${one ? 'Found a game' : `Found ${plural(items.length, 'game')}`}</b>${one ? '' : ' <button type="button" class="link" id="mm-all">Select all</button> <button type="button" class="link" id="mm-none">None</button>'}</p>`
      + (items.length > 12 ? `<input type="search" class="text" id="mm-q" placeholder="Search players, event, year" value="${esc(found.q)}" aria-label="Search the games found">` : '')
      + `<div class="mm-picks">${rows.join('')}</div>`
      + (shown > SHOW_ROWS ? `<p class="muted small">Showing ${SHOW_ROWS} of ${shown.toLocaleString()}: search to find others.</p>` : '')
      + (unnamed ? '<label class="row">Name <input type="text" class="text" id="mm-name" placeholder="optional, e.g. My game vs Anna" maxlength="80"></label>' : '')
      + (making ? '' : '<div class="actions"><button type="button" class="primary" id="mm-addgo">Add game</button></div>');
    renderGo();
    const q = $('mm-q');
    if (q && found.focusQ) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); found.focusQ = false; }
  }
  // Adds the ticked games to the open folder, or to a new one (making)
  async function addPicked() {
    if (adding || found?.busy) return;
    const picked = found?.items.filter((it) => it.pick) || [], create = making;
    const say = (t) => { found = { items: [], q: '', ...found, notes: [t] }; renderFound(); };
    if (!create && !picked.length) return;
    if (create && !$('mm-newname').value.trim()) { say('Give the folder a name first.'); $('mm-newname').focus(); return; }
    if (create && foldersOf(ctx.progress).length >= MAX_FOLDERS) { say(`You can have ${MAX_FOLDERS} folders of your own.`); return; }
    const name = $('mm-name')?.value.trim() || '';
    const keys = keysHere();
    adding = true; renderGo();
    const read = await check(picked, (n) => { const b = $(create ? 'mm-create' : 'mm-addgo'); if (b) b.textContent = `Reading ${n}…`; });
    if (!read) return;   // left, or something else was pasted
    adding = false;
    const p = ctx.progress, fits = room(), t0 = Date.now() - picked.length;
    const fid = create ? newId() : folder, entries = [];
    const bad = [];
    let added = 0, dup = 0, full = 0;
    for (const it of picked) {
      const g = it.info;
      if (g.error) { bad.push(`${tagName(it.raw) || 'a game'} (${g.error})`); continue; }
      if (keys.has(gameKey(g))) { dup++; continue; }
      if (added >= fits) { full++; continue; }
      keys.add(gameKey(g));
      const t = t0 + added, e = { u: newId(t), t, mv: g.moves.join(' ') };   // a time each, so no two ids are the same
      for (const [k, v] of [['w', g.white], ['b', g.black], ['ev', g.event], ['y', g.year], ['r', g.result], ['e', g.ending], ['fen', g.fen], ['ti', name || g.title], ['f', fid === MAIN ? '' : fid]]) if (v) e[k] = v;
      entries.push(e);
      added++;
    }
    const made = create && (added || !picked.length);
    if (made) { const t = Date.now(); (p.folders ||= []).push({ u: newId(t), t, f: fid, n: $('mm-newname').value.trim() }); }
    if (added) p.mygames = [...(p.mygames || []), ...entries];
    if (added || made) ctx.saveProgress();
    const msg = [added && `Added ${plural(added, 'game')}.`, dup && `${plural(dup, 'game')} ${create ? 'twice in there: added once' : 'already in this folder'}.`,
      full && `${plural(full, 'game')} not added: the list is full (${MAX_MINE.toLocaleString()} games of your own in all your folders together).`,
      bad.length && `Not added: ${bad.slice(0, 3).join('; ')}${bad.length > 3 ? ` and ${bad.length - 3} more` : ''}.`].filter(Boolean).join(' ');
    if (!added && !made) { say(msg); return; }
    flash = msg;
    openFolder(fid);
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
    if (!armed) { arm($('gm-remove'), 'Tap again to remove it'); return; }
    const p = ctx.progress, u = game.u;
    p.mygames = (p.mygames || []).filter((x) => x.u !== u);
    if (!p.mygames.length) delete p.mygames;
    (p.del ||= []).push(u);
    ctx.saveProgress();
    flash = `Removed ${gameName(game)}.`;
    back();
  }

  // ------------------------------------------------------------- wire ---
  function back() { stopAuto(); closeAnalysis(); game = null; pr = null; disarm(); setView('list'); renderList(); }
  $('mm-folders').onclick = (e) => { if (e.target.closest('#mm-newbtn')) { openAdd(true); return; } const b = e.target.closest('.gm-row'); if (b) openFolder(b.dataset.folder); };
  $('mm-order').onclick = (e) => { const b = e.target.closest('button'); if (b) setOrder(b.dataset.v === 'length'); };
  $('mm-tofolders').onclick = openFolders;
  $('mm-rename').onclick = () => { const f = $('mm-rename-form'); f.hidden = !f.hidden; if (!f.hidden) { $('mm-rename-in').value = folderName(folder); $('mm-rename-in').select(); } };
  $('mm-rename-form').onsubmit = (e) => { e.preventDefault(); renameFolder($('mm-rename-in').value); };
  $('mm-delete').onclick = deleteFolder;
  $('mm-create').onclick = addPicked;
  $('mm-newname').oninput = () => { named = !!$('mm-newname').value.trim(); };
  $('mm-newname').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); addPicked(); } };
  // which of a folder's two parts are folded, for all folders
  for (const k of ['mine', 'learn']) {
    const d = $(`mm-${k}-box`);
    d.open = !ctx.settings.mmShut?.includes(k);
    d.addEventListener('toggle', () => {
      const shut = ['mine', 'learn'].filter((x) => !$(`mm-${x}-box`).open);
      if (shut.join() !== (ctx.settings.mmShut || []).join()) { ctx.settings.mmShut = shut; ctx.save(); }
    });
  }
  $('mm-learn').onclick = (e) => { if (e.target.closest('#mm-addbtn')) { openAdd(); return; } const b = e.target.closest('.gm-row'); if (b) open(b.dataset.id); };
  $('mm-mine').onclick = (e) => { const b = e.target.closest('.gm-row'); if (b) open(b.dataset.id, 'memory'); };
  $('mm-add-back').onclick = () => { readSeq++; adding = false; if (making) openFolders(); else openFolder(folder); };
  let typing = null;
  $('mm-in').oninput = () => {
    clearTimeout(typing);
    if (making) { readSeq++; found = { items: [], notes: [], busy: 'Reading…' }; renderFound(); }   // no folder before what was pasted is read
    const t = $('mm-in').value; typing = setTimeout(() => read(t), 350);
  };
  $('mm-file').onchange = (e) => readFiles(e.target.files);
  $('mm-in').addEventListener('dragover', (e) => { e.preventDefault(); });
  $('mm-in').addEventListener('drop', (e) => { if (e.dataTransfer?.files?.length) { e.preventDefault(); readFiles(e.dataTransfer.files); } });
  $('mm-found').onclick = (e) => {
    if (e.target.id === 'mm-addgo') { addPicked(); return; }
    if (e.target.id === 'mm-whole') { $('mm-in').value = found.whole; read(found.whole); return; }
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
    renderGo();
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
    show() { visible = true; if (view === 'folders') renderFolders(); else if (view === 'list') renderList(); else if (view === 'game') { ensureBoard(); cg.redrawAll(); } },
    hide() { visible = false; stopAuto(); },
    hasBoard: () => view === 'game',
    /** Stats → Memorised games: shown once a game has a perfect run. */
    async renderStats(box, body) {
      await load();
      const S = memoScores(ctx.progress);
      const gs = allGames().filter((g) => (S.get(g.id)?.perfect || 0) > 0)
        .sort((a, b) => S.get(b.id).perfect - S.get(a.id).perfect || byLength(a, b));
      box.hidden = !gs.length;
      body.innerHTML = gs.map((g) => `<tr><td>${esc(gameName(g))}${g.year ? ` <small class="muted">${esc(g.year)}</small>` : ''}${g.folder === MAIN ? '' : ` <small class="muted">· ${esc(folderName(g.folder))}</small>`}</td><td>${moveCount(g)}</td><td>${S.get(g.id).perfect}</td></tr>`).join('');
    },
    get state() { return { view, folder, game, mode, ply, pr, found }; },
  };
}
