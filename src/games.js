// Miniatures: short games by world champions and other famous players, without notes.
// Browse a game move by move, then switch to Memory: from the starting position you play every
// move of the game, for both sides; after three wrong tries the game move is shown.
// Opening Memory adds the game to "Memorised", so it can be recalled later.
import { makeBoard } from './board.js';
import { Chess } from 'chess.js';
import { countRun } from './progress-model.js';
import { createAnalysis } from './analysis.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const TRIES = 3;
const DAY = 86400e3;
const SORT_AS = { 'Ding Liren': 'Ding', 'Gukesh D': 'Gukesh' };
const surname = (n) => SORT_AS[n] || n.split(/\s+/).pop();
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
function since(t, now = Date.now()) {
  const d = Math.floor((now - t) / DAY);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d < 60 ? `${d} days ago` : `${Math.round(d / 30)} months ago`;
}

export function initGames(ctx) {
  // ctx: { settings, save(), progress (getter), saveProgress(), boardLook(el), deviceId }
  let GAMES = null, cg = null, game = null, mode = 'browse', ply = 0, auto = null;
  let list = 'all', player = '', onlyMate = false, lastRandom = null;
  let pr = null;   // memory-mode state
  let visible = false;
  // Analysis (analysis.js): in Browse you can try other moves and ask Stockfish; after a Memory
  // run the finished game can be looked back at the same way.
  let browseAn = null, memAn = null, memK = null;

  async function load() {
    if (GAMES) return GAMES;
    try { GAMES = (await (await fetch('games.json')).json()).games; } catch { GAMES = []; }
    for (const g of GAMES) g.players ||= [];
    return GAMES;
  }
  const store = () => (ctx.progress.games ||= {});
  const entry = (id) => store()[id];
  // A game is in "Memorised" once Memory mode was opened for it (tag), unless removed later (untag).
  const isMine = (id) => { const s = entry(id); return !!s && (s.tag || 0) > (s.untag || 0); };
  const lastPlayed = (id) => { const s = entry(id) || {}; return s.last || s.tag || 0; };

  // ------------------------------------------------------------ board ---
  function ensureBoard() {
    if (cg) return;
    cg = makeBoard($('gm-board'), {
      animation: { enabled: true, duration: 180 }, highlight: { lastMove: true, check: true },
      movable: { free: false, showDests: false, events: { after: onMemoryMove } },
      draggable: { enabled: true }, premovable: { enabled: false }, drawable: { enabled: true, visible: true },
    });
    ctx.boardLook($('gm-board'));
    browseAn = createAnalysis({ cg, box: $('gm-an-browse'), settings: ctx.settings, save: ctx.save, navEl: $('gm-ctrl'),
      onView: ({ k, inLine }) => { ply = k; renderBrowse(inLine); } });
    memAn = createAnalysis({ cg, box: $('gm-an-mem'), settings: ctx.settings, save: ctx.save, nav: true, keys: true,
      onView: ({ k }) => { memK = k; if (pr) renderMemory($('gm-pfeed').textContent, $('gm-pfeed').className.replace('feedback', '').trim()); } });
  }
  const closeAnalysis = () => { browseAn?.close(); memAn?.close(); memK = null; };
  const START_FEN = new Chess().fen();
  const positions = (moves) => {
    const c = new Chess(), out = [{ fen: c.fen() }];
    for (const s of moves) { const m = c.move(s); out.push({ fen: c.fen(), from: m.from, to: m.to, san: m.san, check: c.inCheck(), turn: c.turn() }); }
    return out;
  };
  function show(p, movable) {
    const pos = game.pos[p];
    const turn = (pos.turn || 'w') === 'w' ? 'white' : 'black';
    cg.set({ fen: pos.fen, lastMove: pos.from ? [pos.from, pos.to] : undefined, check: pos.check ? turn : false,
      turnColor: turn, movable: movable ? { color: turn, dests: dests(new Chess(pos.fen)) } : { color: undefined, dests: new Map() } });
    cg.setAutoShapes([]);
  }
  function dests(c) {
    const d = new Map();
    for (const m of c.moves({ verbose: true })) { if (!d.has(m.from)) d.set(m.from, []); d.get(m.from).push(m.to); }
    return d;
  }

  // ------------------------------------------------------------- list ---
  const matches = (g) => (!player || g.players.includes(player)) && (!onlyMate || g.ending === 'mate');
  function shown() {
    const gs = GAMES.filter((g) => matches(g) && (list === 'all' || isMine(g.id)));
    if (list === 'mine') gs.sort((a, b) => lastPlayed(a.id) - lastPlayed(b.id));   // longest unpractised first
    return gs;
  }
  const moveCount = (g) => Math.ceil(g.moves.length / 2);
  const resultText = (g) => (g.ending === 'mate' ? 'checkmate' : `${g.result === '1-0' ? 'Black' : 'White'} resigned`);
  const names = (g) => `${g.white} – ${g.black}`;

  async function renderList() {
    await load();
    const mineAll = GAMES.filter((g) => isMine(g.id)).length;
    $('gm-mine-n').textContent = mineAll ? `(${mineAll})` : '';
    for (const b of document.querySelectorAll('#gm-lists button')) b.setAttribute('aria-pressed', String(b.dataset.v === list));
    $('gm-onlymate').checked = onlyMate;
    // player menu: famous players with their number of games, by surname
    const counts = new Map();
    for (const g of GAMES) if (list === 'all' || isMine(g.id)) for (const p of g.players) counts.set(p, (counts.get(p) || 0) + 1);
    const ps = [...counts].sort((a, b) => surname(a[0]).localeCompare(surname(b[0])));
    if (player && !counts.has(player)) ps.push([player, 0]);
    $('gm-player').innerHTML = `<option value="">All players</option>` + ps.map(([p, n]) =>
      `<option value="${esc(p)}"${p === player ? ' selected' : ''}>${esc(p)} (${n})</option>`).join('');
    const gs = shown();
    $('gm-count').textContent = plural(gs.length, 'game');
    $('gm-random').textContent = list === 'mine' ? 'Recall a random game' : 'Random game';
    $('gm-random').disabled = !gs.length;
    $('gm-hint').textContent = list === 'mine'
      ? 'Games you have played from memory, the longest unpractised first. Opening one starts Memory mode.'
      : 'Short games by world champions and other famous players. Browse a game, then play it from memory, moving for both sides.';
    $('gm-list').innerHTML = gs.map((g) => {
      const s = entry(g.id);
      let badge = '';
      if (s?.mastered) badge = '<span class="ok" title="Played from memory without a mistake">✓</span>';
      else if (s?.best) badge = `<span class="muted small">best: ${plural(s.best.mistakes, 'mistake')}</span>`;
      const mine = list === 'mine'
        ? ` · ${s?.last ? `practised ${since(s.last)}` : 'not finished yet'}`
        : isMine(g.id) ? ' · <span class="tag">memorised</span>' : '';
      return `<button type="button" class="gm-row" data-id="${esc(g.id)}"><span><b>${esc(names(g))}</b>${g.year ? ` <small class="muted">${esc(g.year)}</small>` : ''}</span>
        <span class="muted small">${moveCount(g)} moves · ${resultText(g)}${mine} ${badge}</span></button>`;
    }).join('') || `<p class="muted">${list === 'mine'
      ? (mineAll ? 'None of your memorised games match this filter.' : 'No games yet. Open a game and switch to Memory: it is then added here.')
      : 'No games match.'}</p>`;
  }
  function randomGame() {
    const gs = shown();
    if (!gs.length) return;
    let pool = gs.filter((g) => g.id !== lastRandom);
    if (list === 'all') { const fresh = pool.filter((g) => !isMine(g.id)); if (fresh.length) pool = fresh; }
    if (!pool.length) pool = gs;
    const g = pool[Math.floor(Math.random() * pool.length)];
    lastRandom = g.id;
    open(g.id, list === 'mine' ? 'memory' : 'browse');
  }

  // ----------------------------------------------------------- browse ---
  function open(id, m = 'browse') {
    ensureBoard();
    game = GAMES.find((g) => g.id === id);
    if (!game) return;
    game.pos ||= positions(game.moves);
    $('gm-listbox').hidden = true; $('gm-play').hidden = false;
    $('gm-back').textContent = list === 'mine' ? '← Memorised games' : '← All games';
    $('gm-title').textContent = names(game);
    $('gm-sub').textContent = [[game.event, game.year].filter(Boolean).join(' '), game.result.replace('-', '–'), `${moveCount(game)} moves`].filter(Boolean).join(' · ');
    setMode(m);
  }
  function setMode(m) {
    stopAuto();
    closeAnalysis();
    mode = m;
    for (const b of document.querySelectorAll('#gm-mode button')) b.setAttribute('aria-pressed', String(b.dataset.v === m));
    $('gm-browse').hidden = m !== 'browse'; $('gm-memory').hidden = m !== 'memory';
    if (m === 'browse') { ply = 0; browseAn.open({ startFen: START_FEN, sans: game.moves, k: 0, orientation: 'white' }); } else startMemory();
    renderMine();
  }
  function goto(p) { browseAn.goto(p); }
  function renderBrowse(inLine = false) {
    renderMoves($('gm-moves'), game.moves.length, (i) => (i + 1 === ply ? 'cur' : ''), true);
    $('gm-pos').textContent = inLine ? `Your line from move ${Math.floor(ply / 2) + 1}`
      : `${ply} / ${game.moves.length}` + (ply === game.moves.length ? ` · ${resultText(game).replace(/^./, (c) => c.toUpperCase())}` : '');
  }
  function renderMoves(el, upto, cls, clickable) {
    let html = '';
    for (let i = 0; i < upto; i += 2) {
      const cell = (k) => (k < upto ? `<span class="m ${clickable ? 'click' : ''} ${cls(k)}" data-p="${k + 1}">${esc(game.moves[k])}</span>` : '<span></span>');
      html += `<li><span class="n">${i / 2 + 1}.</span>${cell(i)}${cell(i + 1)}</li>`;
    }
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
    if (ply >= game.moves.length) ply = 0;
    $('gm-auto').textContent = '⏸';
    auto = setInterval(() => { if (ply >= game.moves.length) stopAuto(); else goto(ply + 1); }, 1400);
  }
  function stopAuto() { clearInterval(auto); auto = null; const b = $('gm-auto'); if (b) b.textContent = '▶︎ Play'; }

  // ----------------------------------------------------------- memory ---
  function tag(on) {
    const s = store()[game.id] ||= { n: 0 };
    if (on) s.tag = Date.now(); else s.untag = Date.now();
    ctx.saveProgress();
    renderMine();
  }
  function renderMine() {
    const mine = isMine(game.id);
    $('gm-untag').hidden = !mine;
    $('gm-tagged').hidden = !mine;
  }
  function startMemory() {
    closeAnalysis();
    if (!isMine(game.id)) tag(true);
    pr = { ply: 0, here: 0, mistakes: 0, helped: 0, done: false, helpedAt: new Set() };
    show(0, true);
    renderMemory('');
  }
  function onMemoryMove(from, to) {
    if (mode !== 'memory' || !pr || pr.done) return;
    const c = new Chess(game.pos[pr.ply].fen);
    const expected = c.move(game.moves[pr.ply]);
    if (expected.from === from && expected.to === to) { advance(false); return; }
    pr.here++; pr.mistakes++;
    if (pr.here >= TRIES) {
      pr.helpedAt.add(pr.ply); pr.helped++;
      renderMemory(`The game move was ${expected.san}.`, 'bad');
      show(pr.ply, false);
      cg.setAutoShapes([{ orig: expected.from, dest: expected.to, brush: 'green' }]);
      setTimeout(() => advance(true), 900);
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
    if (!pr || pr.done) return;
    pr.here = TRIES - 1;
    onMemoryMove('', '');   // counts as the last try, then plays the move
  }
  function finishMemory() {
    pr.done = true;
    show(game.moves.length, false);
    const st = store(); const s = st[game.id] ||= { n: 0 };
    countRun(s, ctx.deviceId || 'x'); s.last = Date.now();   // runs per device, so merging can add them up
    const score = { mistakes: pr.mistakes, helped: pr.helped };
    if (!s.best || score.mistakes < s.best.mistakes) s.best = score;
    if (score.mistakes === 0) s.mastered = true;
    ctx.saveProgress();
    renderMemory(score.mistakes === 0 ? 'Perfect: the whole game from memory!'
      : `Done: ${plural(score.mistakes, 'mistake')}, ${plural(score.helped, 'move')} shown.`, score.mistakes === 0 ? 'good' : '');
    // look back: step through, try other moves, Stockfish on request
    memAn.open({ startFen: START_FEN, sans: game.moves, k: game.moves.length, orientation: 'white' });
  }
  function renderMemory(msg, cls = '') {
    const n = pr.ply, side = n % 2 === 0 ? 'White' : 'Black';
    $('gm-pstatus').textContent = pr.done ? `Finished · ${resultText(game).replace(/^./, (c) => c.toUpperCase())}` : `Move ${Math.floor(n / 2) + 1}: play ${side}'s move`;
    const f = $('gm-pfeed'); f.textContent = msg; f.className = 'feedback ' + cls;
    $('gm-pscore').textContent = pr.done ? '' : `${plural(pr.mistakes, 'mistake')} · ${pr.helped} shown`;
    renderMoves($('gm-pmoves'), pr.ply, (i) => (pr.helpedAt.has(i) ? 'shown' : 'mine') + (pr.done && memK === i + 1 ? ' cur' : ''), pr.done);
    $('gm-showmove').hidden = pr.done;
    $('gm-nextrecall').hidden = !pr.done;
    $('gm-nextrecall').textContent = list === 'mine' ? 'Recall another game' : 'Another random game';
  }

  // ------------------------------------------------------------- wire ---
  const back = () => { stopAuto(); closeAnalysis(); game = null; pr = null; $('gm-play').hidden = true; $('gm-listbox').hidden = false; renderList(); };
  $('gm-list').onclick = (e) => { const b = e.target.closest('.gm-row'); if (b) open(b.dataset.id, list === 'mine' ? 'memory' : 'browse'); };
  $('gm-lists').onclick = (e) => { const b = e.target.closest('button'); if (b) { list = b.dataset.v; renderList(); } };
  $('gm-player').onchange = (e) => { player = e.target.value; renderList(); };
  $('gm-onlymate').onchange = (e) => { onlyMate = e.target.checked; renderList(); };
  $('gm-random').onclick = randomGame;
  $('gm-mode').onclick = (e) => { const b = e.target.closest('button'); if (b) setMode(b.dataset.v); };
  $('gm-back').onclick = back;
  $('gm-first').onclick = () => goto(0);
  $('gm-prev').onclick = () => { stopAuto(); browseAn.prev(); };
  $('gm-next').onclick = () => { stopAuto(); browseAn.next(); };
  $('gm-last').onclick = () => goto(game.moves.length);
  $('gm-auto').onclick = toggleAuto;
  $('gm-moves').onclick = (e) => { const m = e.target.closest('.m.click'); if (m) { stopAuto(); goto(Number(m.dataset.p)); } };
  $('gm-restart').onclick = startMemory;
  $('gm-pmoves').onclick = (e) => { const m = e.target.closest('.m.click'); if (m && memAn?.active) memAn.goto(Number(m.dataset.p)); };
  $('gm-showmove').onclick = showMove;
  $('gm-untag').onclick = () => tag(false);
  $('gm-nextrecall').onclick = () => { back(); randomGame(); };
  document.addEventListener('keydown', (e) => {
    if (!visible || !game || mode !== 'browse' || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); stopAuto(); browseAn.next(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); stopAuto(); browseAn.prev(); }
    else if (e.key === ' ') { e.preventDefault(); toggleAuto(); }
  });

  return {
    show() { visible = true; ensureBoard(); if (!game) renderList(); cg.redrawAll(); },
    hide() { visible = false; stopAuto(); },
    get state() { return { game, mode, ply, pr, list, player }; },
  };
}
