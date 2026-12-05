// Opening filters: family list (searchable), move explorer with live counts and saved
// lines, and "my games" (openings you play, imported from Lichess or Chess.com).
import { makeBoard } from './board.js';
import { Chess } from 'chess.js';
import { assertOnline } from './net.js';
import { FEATURES } from './features.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const family = (name) => (name || '').split(':')[0].trim();
export const variation = (name) => (name || '').split(',')[0].trim();
const levelName = (name, level) => (level === 'family' ? family(name) : variation(name));

// ------------------------------------------------------------ opening names --
let NAMES = null;          // "e4 c5 Nf3" -> [eco, name]   (Lichess chess-openings, CC0)
let namesLoading = null;
export function loadNames() {
  if (NAMES) return Promise.resolve(NAMES);
  namesLoading ||= fetch('openings.json').then((r) => r.json()).then((d) => (NAMES = d)).catch(() => (NAMES = {}));
  return namesLoading;
}
/** Name of the longest named prefix of a SAN move list, or null. */
export function nameMoves(moves) {
  if (!NAMES) return null;
  for (let n = Math.min(moves.length, 36); n > 0; n--) {
    const hit = NAMES[moves.slice(0, n).join(' ')];
    if (hit) return { eco: hit[0], name: hit[1], plies: n };
  }
  return null;
}

// ------------------------------------------------------------ the filter ----
/** Does puzzle p pass the opening filter f? (f from settings.openFilter) */
export function openingMatches(p, f, rep) {
  if (!f) return true;
  if (f.kind === 'family') return family(p.opening) === f.name;
  if (f.kind === 'line') return lineMatch(p.st, f._str || (f._str = f.moves.join(' ')));
  if (f.kind === 'rep') return repMatches(p, rep);
  return true;
}
// p.st is the game's opening moves as one space-separated string
const lineMatch = (st, line) => !line || st === line || (st.length > line.length && st.startsWith(line) && st.charCodeAt(line.length) === 32);
function repMatches(p, rep) {
  if (!rep || !rep.selected || !rep.selected.length) return false;
  const key = levelName(p.opening, rep.level);
  if (!rep._sets) {
    rep._sets = { white: new Set(), black: new Set(), any: new Set() };
    for (const k of rep.selected) {
      const [c, n] = k.split('|');
      rep._sets[c].add(n); rep._sets.any.add(n);
    }
  }
  return rep.side === 'both' ? rep._sets.any.has(key) : rep._sets[p.color].has(key);
}
export function describeFilter(f, rep) {
  if (!f) return '';
  if (f.kind === 'family') return f.name;
  if (f.kind === 'line') return f.label ? `${f.label} (${lineText(f.moves)})` : lineText(f.moves);
  if (f.kind === 'rep') return `openings from ${rep?.user || 'your games'}${rep?.side === 'both' ? '' : ', your side'}`;
  return '';
}
export function lineText(moves, firstPly = 0) {
  let out = '';
  moves.forEach((m, i) => {
    const ply = firstPly + i;
    if (ply % 2 === 0) out += `${ply / 2 + 1}. ${m} `;
    else out += (i === 0 ? `${(ply + 1) / 2}… ` : '') + `${m} `;
  });
  return out.trim();
}

// ----------------------------------------------------------------- the UI ---
export function initOpenings(ctx) {
  // ctx: { settings, save(), changed(), basePool(), allPuzzles() }
  const S = ctx.settings;
  S.savedLines ||= [];
  let mode = 'families';
  const showAll = { white: false, black: false };
  let ex = { moves: [], cg: null };

  const root = $('open-box');
  root.addEventListener('click', onClick);
  $('fam-search').oninput = renderFamilies;
  $('ex-san').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); typeMove(); } });

  // the mode's own opening filter: settings.openFilter (Opening) or settings.tOpenFilter (Tactics)
  const fKey = () => ctx.filterKey?.() || 'openFilter';
  function setFilter(f) { S[fKey()] = f; if (S.rep) delete S.rep._sets; ctx.save(); ctx.changed(); render(); }

  function onClick(e) {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act, v = b.dataset.v;
    if (act === 'mode') { mode = v; render(); }
    else if (act === 'clear') setFilter(null);
    else if (act === 'family') setFilter({ kind: 'family', name: v });
    else if (act === 'saved') { const l = S.savedLines[Number(v)]; ex.moves = [...l.moves]; setFilter({ kind: 'line', moves: [...l.moves], label: l.name }); }
    else if (act === 'del-saved') { S.savedLines.splice(Number(v), 1); ctx.save(); render(); }
    else if (act === 'ex-next') { ex.moves.push(v); syncExplorer(true); }
    else if (act === 'ex-back') { ex.moves.pop(); syncExplorer(true); }
    else if (act === 'ex-reset') { ex.moves = []; syncExplorer(true); }
    else if (act === 'ex-flip') { ex.cg && ex.cg.toggleOrientation(); }
    else if (act === 'ex-save') {
      const name = $('ex-name').value.trim() || nameMoves(ex.moves)?.name || lineText(ex.moves);
      if (!ex.moves.length) return;
      S.savedLines.push({ name, moves: [...ex.moves] });
      $('ex-name').value = '';
      setFilter({ kind: 'line', moves: [...ex.moves], label: name });
    } else if (act === 'rep-import') importGames();
    else if (act === 'rep-all') { toggleAll(v, true); } else if (act === 'rep-none') { toggleAll(v, false); }
    else if (act === 'rep-use') { setFilter({ kind: 'rep' }); }
    else if (act === 'rep-more') { showAll[v] = true; render(); }
    else if (act === 'rep-less') { showAll[v] = false; render(); }
  }

  // --- families ---------------------------------------------------------
  function renderFamilies() {
    const q = $('fam-search').value.trim().toLowerCase();
    const base = ctx.basePool();
    const fam = new Map();
    for (const p of base) { const f = family(p.opening); if (f) fam.set(f, (fam.get(f) || 0) + 1); }
    const f = S[fKey()];
    let html = '';
    if (S.savedLines.length) {
      html += `<div class="ol-head">Your saved lines</div>`;
      html += S.savedLines.map((l, i) => {
        const lf = { kind: 'line', moves: l.moves };
        const n = base.filter((p) => openingMatches(p, lf)).length;
        const on = f && f.kind === 'line' && f.label === l.name && f.moves.join(' ') === l.moves.join(' ');
        return `<div class="ol-row${on ? ' on' : ''}"><button type="button" data-act="saved" data-v="${i}"><b>${esc(l.name)}</b><small>${esc(lineText(l.moves))}</small></button><span class="cnt">${n}</span><button type="button" class="x" data-act="del-saved" data-v="${i}" aria-label="Delete ${esc(l.name)}">✕</button></div>`;
      }).join('');
    }
    if (FEATURES.gameImport && S.rep && S.rep.selected?.length) {
      const n = base.filter((p) => repMatches(p, S.rep)).length;
      html += `<div class="ol-head">From your games</div><div class="ol-row${f?.kind === 'rep' ? ' on' : ''}"><button type="button" data-act="rep-use"><b>${esc(S.rep.user)}'s openings</b><small>${S.rep.selected.length} openings · ${S.rep.side === 'both' ? 'both sides' : 'your side'}</small></button><span class="cnt">${n}</span></div>`;
    }
    const list = [...fam].filter(([k]) => !q || k.toLowerCase().includes(q)).sort((a, b) => b[1] - a[1]);
    html += `<div class="ol-head">Opening families</div>` + (list.length ? list.map(([k, n]) =>
      `<div class="ol-row${f?.kind === 'family' && f.name === k ? ' on' : ''}"><button type="button" data-act="family" data-v="${esc(k)}">${esc(k)}</button><span class="cnt">${n}</span></div>`).join('')
      : `<p class="muted small">No opening matches “${esc(q)}”.</p>`);
    $('fam-list').innerHTML = html;
  }

  // --- move explorer ----------------------------------------------------
  function ensureBoard() {
    if (ex.cg) return;
    ex.cg = makeBoard($('ex-board'), {
      coordinates: false, animation: { enabled: true, duration: 150 },
      movable: { free: false, showDests: false, events: { after: (from, to) => {
        const c = chessAt(ex.moves);
        try { const m = c.move({ from, to, promotion: 'q' }); ex.moves.push(m.san); } catch { /* ignore */ }
        syncExplorer(true);
      } } },
      draggable: { enabled: true }, premovable: { enabled: false },
    });
  }
  const chessAt = (moves) => { const c = new Chess(); for (const m of moves) c.move(m); return c; };
  function dests(c) {
    const d = new Map();
    for (const m of c.moves({ verbose: true })) { if (!d.has(m.from)) d.set(m.from, []); d.get(m.from).push(m.to); }
    return d;
  }
  function typeMove() {
    const t = $('ex-san').value.trim();
    if (!t) return;
    const c = chessAt(ex.moves);
    try { const m = c.move(t); ex.moves.push(m.san); $('ex-san').value = ''; $('ex-msg').textContent = ''; syncExplorer(true); }
    catch { $('ex-msg').textContent = `“${t}” isn't a legal move here.`; }
  }
  function syncExplorer(apply) {
    ensureBoard();
    const c = chessAt(ex.moves);
    const hist = c.history({ verbose: true });
    const last = hist[hist.length - 1];
    ex.cg.set({ fen: c.fen(), turnColor: c.turn() === 'w' ? 'white' : 'black', lastMove: last ? [last.from, last.to] : undefined,
      check: c.inCheck() ? (c.turn() === 'w' ? 'white' : 'black') : false,
      movable: { color: c.turn() === 'w' ? 'white' : 'black', dests: dests(c) } });
    if (apply) {
      if (ex.moves.length) setFilter({ kind: 'line', moves: [...ex.moves] });
      else if (S[fKey()]?.kind === 'line') setFilter(null);
      else render();
    }
  }
  function renderExplorer() {
    ensureBoard();
    const base = ctx.basePool();
    const n = ex.moves.length;
    const lf = { kind: 'line', moves: ex.moves };
    const match = base.filter((p) => openingMatches(p, lf));
    const named = nameMoves(ex.moves);
    $('ex-line').innerHTML = n ? `${esc(lineText(ex.moves))}${named ? ` <span class="muted">· ${esc(named.eco)} ${esc(named.name)}</span>` : ''}` : '<span class="muted">Starting position: play moves on the board or type them.</span>';
    $('ex-count').textContent = `${match.length.toLocaleString()} puzzle${match.length === 1 ? '' : 's'} ${n ? 'start this way' : 'in total'}`;
    const next = new Map();
    const cut = n ? ex.moves.join(' ').length + 1 : 0;
    for (const p of match) {
      if (p.st.length <= cut) continue;
      const end = p.st.indexOf(' ', cut);
      const m = p.st.slice(cut, end < 0 ? undefined : end);
      next.set(m, (next.get(m) || 0) + 1);
    }
    const rows = [...next].sort((a, b) => b[1] - a[1]).slice(0, 12);
    const total = rows.reduce((s, [, k]) => s + k, 0) || 1;
    $('ex-next').innerHTML = rows.length ? rows.map(([m, k]) => `<button type="button" class="nx" data-act="ex-next" data-v="${esc(m)}"><span class="mv">${esc(m)}</span><span class="bar"><i style="width:${Math.round(100 * k / rows[0][1])}%"></i></span><span class="cnt">${k}</span><span class="pct muted">${Math.round(100 * k / total)}%</span></button>`).join('')
      : `<p class="muted small">${n ? 'No puzzle games continue past this point.' : ''}</p>`;
    const used = S[fKey()]?.kind === 'line' && S[fKey()].moves.join(' ') === ex.moves.join(' ');
    $('ex-name').placeholder = named ? named.name : 'Name this line';
    $('ex-status').textContent = n ? (used ? 'Training now uses this line.' : '') : '';
  }

  // --- my games ---------------------------------------------------------
  function renderRep() {
    const r = S.rep;
    $('rep-site').value = r?.site || 'lichess';
    $('rep-user').value = r?.user || '';
    for (const sp of ['blitz', 'rapid', 'classical']) $('rep-' + sp).checked = r ? r.speeds.includes(sp) : true;
    $('rep-max').value = String(r?.max || 300);
    if (!r || !r.entries) { $('rep-result').innerHTML = ''; return; }
    for (const el of document.querySelectorAll('input[name=rep-side]')) el.checked = el.value === (r.side || 'mine');
    $('rep-level').value = r.level || 'variation';
    const base = ctx.basePool();
    const sel = new Set(r.selected);
    const grouped = groupEntries(r);
    const block = (color) => {
      const all = grouped[color];
      if (!all.length) return `<p class="muted small">No games as ${color}.</p>`;
      // show the 12 most played (plus anything ticked), the rest behind "show all"
      const items = showAll[color] ? all : all.filter((e, i) => i < 12 || sel.has(`${color}|${e.name}`));
      const more = all.length - items.length;
      return items.map((e) => {
        const key = `${color}|${e.name}`;
        const n = base.filter((p) => levelName(p.opening, r.level) === e.name && (r.side === 'both' || p.color === color)).length;
        return `<label class="rep-row"><input type="checkbox" data-key="${esc(key)}" ${sel.has(key) ? 'checked' : ''}><span class="nm">${esc(e.name)}</span><span class="muted small">${e.games} game${e.games === 1 ? '' : 's'}</span><span class="cnt">${n}</span></label>`;
      }).join('') + (more > 0 ? `<button type="button" class="link" data-act="rep-more" data-v="${color}">Show all ${all.length} openings</button>`
        : showAll[color] && all.length > 12 ? `<button type="button" class="link" data-act="rep-less" data-v="${color}">Show fewer</button>` : '');
    };
    $('rep-result').innerHTML = `
      <p class="small">${r.total} games by <b>${esc(r.user)}</b> (${esc(r.site === 'chesscom' ? 'Chess.com' : 'Lichess')}, ${esc(r.speeds.join(', '))}). Checked openings feed your puzzles; numbers on the right are matching puzzles.</p>
      <div class="rep-cols">
        <div><div class="ol-head">As White <button type="button" class="link" data-act="rep-all" data-v="white">all</button> <button type="button" class="link" data-act="rep-none" data-v="white">none</button></div>${block('white')}</div>
        <div><div class="ol-head">As Black <button type="button" class="link" data-act="rep-all" data-v="black">all</button> <button type="button" class="link" data-act="rep-none" data-v="black">none</button></div>${block('black')}</div>
      </div>
      <button type="button" class="primary wide" data-act="rep-use">Train on these openings (${base.filter((p) => repMatches(p, r)).length} puzzles)</button>`;
    for (const cb of $('rep-result').querySelectorAll('input[type=checkbox]')) {
      cb.onchange = () => {
        const s = new Set(r.selected);
        cb.checked ? s.add(cb.dataset.key) : s.delete(cb.dataset.key);
        r.selected = [...s]; delete r._sets; ctx.save(); refreshAfterRepChange();
      };
    }
  }
  function refreshAfterRepChange() { if (S[fKey()]?.kind === 'rep') ctx.changed(); render(); }
  function groupEntries(r) {
    const out = { white: new Map(), black: new Map() };
    for (const e of r.entries) {
      const k = levelName(e.name, r.level);
      out[e.color].set(k, (out[e.color].get(k) || 0) + e.games);
    }
    const arr = (m) => [...m].map(([name, games]) => ({ name, games })).sort((a, b) => b.games - a.games);
    return { white: arr(out.white), black: arr(out.black) };
  }
  function toggleAll(color, on) {
    const r = S.rep; const s = new Set(r.selected);
    for (const e of groupEntries(r)[color]) { const k = `${color}|${e.name}`; on ? s.add(k) : s.delete(k); }
    r.selected = [...s]; delete r._sets; ctx.save(); refreshAfterRepChange();
  }
  for (const el of document.querySelectorAll('input[name=rep-side]')) el.onchange = () => { S.rep.side = el.value; delete S.rep._sets; ctx.save(); refreshAfterRepChange(); };
  $('rep-level').onchange = (e) => {
    const r = S.rep; r.level = e.target.value; delete r._sets;
    r.selected = defaultSelection(r); ctx.save(); refreshAfterRepChange();
  };

  async function importGames() {
    const site = $('rep-site').value, user = $('rep-user').value.trim();
    const speeds = ['blitz', 'rapid', 'classical'].filter((s) => $('rep-' + s).checked);
    const max = Number($('rep-max').value);
    const msg = (t) => { $('rep-msg').textContent = t; };
    if (!user) { msg('Enter a username first.'); return; }
    if (!speeds.length) { msg('Pick at least one time control.'); return; }
    $('rep-import').disabled = true;
    try {
      const games = await fetchGames({ site, user, speeds, max, onProgress: (n) => msg(`Loading games… ${n}`) });
      if (!games.length) { msg(`No ${speeds.join('/')} games found for “${user}”.`); return; }
      await loadNames();
      const counts = new Map();
      for (const g of games) {
        const name = g.opening || nameMoves(g.moves)?.name;
        if (!name) continue;
        const k = `${g.color}|${name}`;
        counts.set(k, (counts.get(k) || 0) + 1);
      }
      const entries = [...counts].map(([k, n]) => { const [color, name] = k.split('|'); return { color, name, games: n }; });
      const prev = S.rep;
      S.rep = { site, user, speeds, max, total: games.length, entries, level: prev?.level || 'variation', side: prev?.side || 'mine', fetched: Date.now() };
      S.rep.selected = defaultSelection(S.rep);
      ctx.save();
      msg(`Loaded ${games.length} games.`);
      refreshAfterRepChange();
    } catch (err) {
      msg(`Couldn't load games: ${err.message}`);
    } finally { $('rep-import').disabled = false; }
  }
  // Pre-tick the openings that make up most of your games (at least 2 games each).
  function defaultSelection(r) {
    const g = groupEntries(r), sel = [];
    for (const color of ['white', 'black']) {
      const total = g[color].reduce((s, e) => s + e.games, 0);
      let acc = 0;
      for (const e of g[color]) {
        if (e.games < 2 || acc >= 0.8 * total) break;
        sel.push(`${color}|${e.name}`); acc += e.games;
      }
    }
    return sel;
  }

  // --- render -------------------------------------------------------------
  function render() {
    for (const b of root.querySelectorAll('[data-act=mode]')) b.setAttribute('aria-pressed', String(b.dataset.v === mode));
    for (const m of ['families', 'explorer', 'games']) $('om-' + m).hidden = m !== mode;
    const f = S[fKey()];
    $('open-active').innerHTML = f ? `<span>Training on: <b>${esc(describeFilter(f, S.rep))}</b></span><button type="button" data-act="clear">Clear</button>` : '<span class="muted">Training on: any opening</span>';
    if (mode === 'families') renderFamilies();
    if (mode === 'explorer') {
      if (!ex.moves.length && f?.kind === 'line') ex.moves = [...f.moves];
      syncExplorer(false); renderExplorer(); loadNames().then(() => mode === 'explorer' && renderExplorer()); }
    if (mode === 'games') renderRep();
  }
  return { render, setLine(moves) { ex.moves = [...moves]; } };
}

// ------------------------------------------------------------- game import --
/** Returns [{color, moves:[SAN], opening?: string, ...extra}] for the user's games. */
export async function fetchGames({ site, user, speeds, max, onProgress, extra = false }) {
  assertOnline();
  return site === 'chesscom' ? fetchChessCom(user, speeds, max, onProgress, extra) : fetchLichess(user, speeds, max, onProgress, extra);
}

async function fetchLichess(user, speeds, max, onProgress, extra) {
  const params = new URLSearchParams({ max: String(max), perfType: speeds.join(','), moves: 'true', opening: 'true',
    clocks: extra ? 'true' : 'false', evals: 'false', pgnInJson: 'false' });
  const res = await fetch(`https://lichess.org/api/games/user/${encodeURIComponent(user)}?${params}`, { headers: { Accept: 'application/x-ndjson' } });
  if (res.status === 404) throw new Error(`no Lichess user “${user}”`);
  if (res.status === 429) throw new Error('Lichess is rate-limiting requests; try again in a minute');
  if (!res.ok) throw new Error(`Lichess answered ${res.status}`);
  const me = user.toLowerCase();
  const out = [];
  const reader = res.body.getReader(), dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (value) buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      const g = JSON.parse(line);
      if (g.variant !== 'standard' || g.initialFen) continue;
      const color = g.players?.white?.user?.id === me ? 'white' : g.players?.black?.user?.id === me ? 'black' : null;
      if (!color) continue;
      const rec = { color, moves: (g.moves || '').split(' ').filter(Boolean), opening: g.opening?.name };
      if (extra) Object.assign(rec, { id: g.id, url: `https://lichess.org/${g.id}/${color}`, speed: g.speed, status: g.status, winner: g.winner || null,
        clocks: g.clocks || null, clock: g.clock || null, date: g.createdAt, opponent: g.players?.[color === 'white' ? 'black' : 'white']?.user?.name || '?',
        myRating: g.players?.[color]?.rating, oppRating: g.players?.[color === 'white' ? 'black' : 'white']?.rating });
      out.push(rec);
      if (onProgress && out.length % 20 === 0) onProgress(out.length);
    }
    if (done) break;
  }
  return out;
}

async function fetchChessCom(user, speeds, max, onProgress, extra) {
  const base = `https://api.chess.com/pub/player/${encodeURIComponent(user.toLowerCase())}`;
  const ar = await fetch(`${base}/games/archives`);
  if (ar.status === 404) throw new Error(`no Chess.com user “${user}”`);
  if (!ar.ok) throw new Error(`Chess.com answered ${ar.status}`);
  const months = ((await ar.json()).archives || []).reverse();
  const me = user.toLowerCase();
  const out = [];
  for (const url of months) {
    if (out.length >= max) break;
    const r = await fetch(url);
    if (!r.ok) continue;
    const games = ((await r.json()).games || []).reverse();
    for (const g of games) {
      if (out.length >= max) break;
      if (g.rules !== 'chess' || !speeds.includes(g.time_class) || !g.pgn) continue;
      const color = g.white?.username?.toLowerCase() === me ? 'white' : g.black?.username?.toLowerCase() === me ? 'black' : null;
      if (!color) continue;
      const { moves, clocks, headers } = parsePgn(g.pgn);
      if (headers.SetUp === '1') continue;
      const rec = { color, moves };
      if (extra) {
        const mine = g[color], opp = g[color === 'white' ? 'black' : 'white'];
        const [base0, inc] = String(g.time_control || '0').split('+').map(Number);
        Object.assign(rec, { id: g.uuid || g.url, url: g.url, speed: g.time_class,
          status: mine.result === 'win' ? 'win' : mine.result === 'timeout' ? 'outoftime' : ['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'].includes(mine.result) ? 'draw' : mine.result,
          winner: mine.result === 'win' ? color : opp.result === 'win' ? (color === 'white' ? 'black' : 'white') : null,
          clocks, clock: { initial: base0 || 0, increment: inc || 0 }, date: (g.end_time || 0) * 1000, opponent: opp.username, myRating: mine.rating, oppRating: opp.rating });
      }
      out.push(rec);
    }
    if (onProgress) onProgress(out.length);
  }
  return out;
}

/** Minimal PGN reader: headers, SAN moves, and %clk comments (as centiseconds). */
export function parsePgn(pgn) {
  const headers = {};
  for (const m of pgn.matchAll(/^\[(\w+)\s+"([^"]*)"\]/gm)) headers[m[1]] = m[2];
  const body = pgn.replace(/^\[.*\]\s*$/gm, '');
  const moves = [], clocks = [];
  const re = /\{([^}]*)\}|(\d+\.(?:\.\.)?)|([^\s{}]+)/g;
  let m;
  while ((m = re.exec(body))) {
    if (m[1] !== undefined) {
      const c = /%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(m[1]);
      if (c && moves.length) clocks[moves.length - 1] = Math.round((Number(c[1]) * 3600 + Number(c[2]) * 60 + Number(c[3])) * 100);
    } else if (m[3] && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(m[3]) && !/^\$\d+$/.test(m[3])) {
      moves.push(m[3].replace(/[!?]+$/, ''));
    }
  }
  return { moves, clocks: clocks.length ? clocks : null, headers };
}
