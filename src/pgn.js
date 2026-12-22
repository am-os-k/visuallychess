// Reading games for More → Memorisation (src/memo.js) from whatever is pasted or opened:
//  - PGN: one game or a whole database, with comments, variations, NAGs, clocks and "%" lines
//  - plain move lists: "1.e4 e5 2.Nf3", "e4 e5 Nf3", coordinates "e2e4 e7e5" or "e2-e4",
//    figurines (♘f3), 0-0 castling, and German / Dutch piece letters (Sf3, Pf3, Lb5, Td1, Dh5)
//  - Lichess links: games, studies (all chapters or one), broadcasts (a round, one game, all rounds)
// Pure functions except fetchLichess, so they can be tested in Node.
import { Chess, validateFen } from 'chess.js';

export const START_FEN = new Chess().fen();
export const MAX_PLIES = 400;
const RESULT = /^(1-0|0-1|1\/2-1\/2|½-½|\*)$/;

// ------------------------------------------------------------------ split ---
// Text → raw games { tags, toks (main-line move tokens), result }. Variations and comments are
// dropped. A new game starts at a header after moves, or after a result.
export function splitGames(text) {
  const src = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const re = /\[\s*([A-Za-z0-9_]+)\s+"((?:[^"\\]|\\.)*)"\s*\]|\{[^}]*\}?|;[^\n]*|^%[^\n]*|\(|\)|\$\d+|\d+\s*\.(?:\s*\.\.|\.\.|…)?|[^\s{}()[\];]+|\[/gm;
  const games = [];
  let g = { tags: {}, toks: [], result: '' }, depth = 0;
  const done = () => { if (g.toks.length || Object.keys(g.tags).length) games.push(g); g = { tags: {}, toks: [], result: '' }; depth = 0; };
  for (const m of src.matchAll(re)) {
    const t = m[0];
    if (m[1]) {   // a header
      if (g.toks.length || g.result) done();
      g.tags[m[1]] = m[2].replace(/\\(["\\])/g, '$1').trim();
    } else if (t === '(') depth++;
    else if (t === ')') depth = Math.max(0, depth - 1);
    else if (depth || t[0] === '{' || t[0] === ';' || t[0] === '%' || t[0] === '$' || t === '[' || /^\d+\s*\./.test(t)) continue;
    else if (RESULT.test(t)) { g.result = t === '½-½' ? '1/2-1/2' : t; done(); }
    else g.toks.push(t);
  }
  done();
  return games;
}

// ------------------------------------------------------------------ moves ---
const FIG = { '♔': 'K', '♕': 'Q', '♖': 'R', '♗': 'B', '♘': 'N', '♚': 'K', '♛': 'Q', '♜': 'R', '♝': 'B', '♞': 'N', '♙': '', '♟': '' };
const LOCAL = { S: 'N', P: 'N', L: 'B', T: 'R', D: 'Q' };   // German (S, L, T, D) and Dutch (P, L, T, D)
function clean(tok, local) {
  let s = tok.replace(/[♔♕♖♗♘♚♛♜♝♞♙♟]/g, (c) => FIG[c]);
  s = s.replace(/e\.?p\.?$/i, '').replace(/[!?⁉⁈‼⁇□+#‡†]+$/u, '').replace(/[!?]+$/, '');
  if (/^[0O]-[0O](-[0O])?$/i.test(s)) return s.length > 3 ? 'O-O-O' : 'O-O';
  if (local && LOCAL[s[0]]) s = LOCAL[s[0]] + s.slice(1);
  if (local) s = s.replace(/=([SPLTD])$/, (_, p) => `=${LOCAL[p]}`);
  return s;
}
const NOTE = /^[!?+\-=∞±∓⩲⩱□○↑→⇆∆<>/]+$/u;   // evaluation signs between moves
const looksLikeMove = (t) => /[a-h][1-8]|^[0O]-[0O]/i.test(t);

function play(fen, toks, local) {
  const c = new Chess(fen), sans = [];
  for (let i = 0; i < toks.length; i++) {
    const s = clean(toks[i], local);
    if (!s || NOTE.test(s)) continue;
    if (!sans.length && !looksLikeMove(s)) continue;   // a title or names before the moves
    let m = null;
    try { m = c.move(s); } catch { m = null; }
    if (!m) {
      // words after the moves ("White resigns") are left out; anything else is an error
      if (toks.slice(i).every((t) => !looksLikeMove(t))) break;
      return { sans, c, bad: toks[i], at: sans.length };
    }
    sans.push(m.san);
  }
  return { sans, c };
}

// a study's chapter: its Event is "study: chapter", which says nothing about the game itself
const fromStudy = (T) => !!T.StudyName && String(T.Event || '').startsWith(T.StudyName);
const known = (v) => (v && v !== '?' && !/^\?+$/.test(v) ? v : '');
/**
 * One raw game → { white, black, title, event, year, result, ending, moves (SAN), fen } or
 * { error } (a variant, an illegal move, no moves). ending: 'mate', 'win', 'draw' or ''.
 */
export function readGame(raw) {
  const T = raw.tags || {};
  if (T.Variant && !/^(standard|from position|chess)$/i.test(T.Variant)) return { error: `${T.Variant} games can't be used` };
  let fen = START_FEN;
  if (T.FEN && T.SetUp !== '0') {
    if (!validateFen(T.FEN).ok) return { error: 'its start position (FEN) is not valid' };
    fen = new Chess(T.FEN).fen();
  }
  if (!raw.toks.length) return { error: 'it has no moves' };
  let r = play(fen, raw.toks, false);
  if (r.bad && raw.toks.some((t) => /^[SPLTD][a-h1-8x]/.test(t))) { const r2 = play(fen, raw.toks, true); if (!r2.bad || r2.at > r.at) r = r2; }
  if (r.bad) {
    const n = Math.floor(r.at / 2) + 1, dots = r.at % 2 ? '...' : '.';
    return { error: `move ${n}${dots}${r.bad} is not legal there` };
  }
  if (!r.sans.length) return { error: 'it has no moves' };
  if (r.sans.length > MAX_PLIES) return { error: `it is too long (more than ${MAX_PLIES / 2} moves)` };
  const result = ['1-0', '0-1', '1/2-1/2'].includes(T.Result) ? T.Result : RESULT.test(raw.result) && raw.result !== '*' ? raw.result : '';
  const mate = r.c.isCheckmate();
  const res = mate ? (r.c.turn() === 'w' ? '0-1' : '1-0') : result;
  const date = known(T.Date) || known(T.UTCDate) || '';
  const out = {
    white: known(T.White), black: known(T.Black), event: fromStudy(T) ? '' : known(T.Event), year: /^\d{4}/.test(date) ? date.slice(0, 4) : '',
    result: res, ending: mate ? 'mate' : res === '1/2-1/2' ? 'draw' : res ? 'win' : '', moves: r.sans,
  };
  if (fen !== START_FEN) out.fen = fen;
  const title = known(T.ChapterName) || (!out.white && !out.black ? out.event : '');
  if (title) out.title = title;
  return out;
}

/** What raw games have in common, as a name for their folder: their study or their event, or ''. */
export function commonName(raws) {
  const T = raws.map((r) => r.tags), same = (f) => { const v = f(T[0]); return v && T.every((t) => f(t) === v) ? v : ''; };
  if (!T.length) return '';
  const study = (t) => { const e = t.Event || '', i = e.indexOf(': '); return i > 0 ? e.slice(0, i) : ''; };
  return same((t) => known(t.StudyName)) || (T.length > 1 && (same((t) => known(t.Event)) || same(study))) || '';
}

/** Moves the same as another game's (same start)? */
export const gameKey = (g) => `${g.fen || ''}|${g.moves.join(' ')}`;

// ------------------------------------------------------------------ links ---
const LI = /^(?:https?:\/\/)?(?:[a-z]{2}\.|www\.)?lichess\.org\/([^\s?#]*)/i;
const ID8 = /^[A-Za-z0-9]{8}$/;
/** A Lichess link → { url: the PGN download, what, whole?: the study's link, for a chapter } or { error };
 *  null if it isn't a Lichess link. */
export function lichessSource(text) {
  const m = LI.exec(String(text).trim());
  if (!m) return null;
  const p = m[1].split('/').filter(Boolean);
  const api = 'https://lichess.org';
  const S = '?clocks=false&comments=false&variations=false';
  if (p[0] === 'study' && ID8.test(p[1] || '')) {
    return ID8.test(p[2] || '') ? { url: `${api}/api/study/${p[1]}/${p[2]}.pgn${S}`, what: 'study chapter', whole: `${api}/study/${p[1]}` }
      : { url: `${api}/api/study/${p[1]}.pgn${S}`, what: 'study' };
  }
  if (p[0] === 'broadcast') {
    const ids = p.slice(1).filter((x) => ID8.test(x));
    if (p.length >= 5 && ID8.test(p[3]) && ID8.test(p[4])) return { url: `${api}/api/study/${p[3]}/${p[4]}.pgn${S}`, what: 'broadcast game' };
    if (p.length >= 4 && ID8.test(p[3])) return { url: `${api}/api/broadcast/round/${p[3]}.pgn`, what: 'broadcast round' };
    if (p.length === 3 && ID8.test(p[2])) return { url: `${api}/api/broadcast/${p[2]}.pgn`, what: 'broadcast' };
    if (ids.length) return { url: `${api}/api/broadcast/round/${ids[ids.length - 1]}.pgn`, what: 'broadcast round' };
    return { error: 'Open a round of the broadcast on Lichess and paste that link.' };
  }
  let id = '';
  if ((p[0] === 'embed' && p[1] === 'game') || (p[0] === 'game' && p[1] === 'export')) id = p[2] || '';
  else if (p[0] === 'embed') id = p[1] || '';
  else id = p[0] || '';
  if (/^[A-Za-z0-9]{8}([A-Za-z0-9]{4})?$/.test(id)) return { url: `${api}/game/export/${id.slice(0, 8)}?clocks=false&evals=false&opening=false`, what: 'game' };
  return { error: 'This Lichess page has no game to read. Paste the link of a game, a study or a broadcast.' };
}
/** Sites whose games can't be fetched from here: what to do instead. */
export function otherSite(text) {
  const m = /^(?:https?:\/\/)?(?:www\.)?([a-z0-9.-]+\.[a-z]{2,})(\/\S*)?$/i.exec(String(text).trim());
  if (!m) return null;
  const host = m[1].toLowerCase();
  if (/chess\.com$/.test(host)) return 'Chess.com links can\u2019t be read here. On Chess.com, open the game, choose Share, then PGN, copy it and paste it here.';
  if (/chessgames\.com$/.test(host)) return 'chessgames.com links can\u2019t be read here. Open the game there, use “Download” (PGN) or copy the moves, and paste them here.';
  return `Games can\u2019t be read from ${host} here. Copy the game\u2019s PGN or moves on that site and paste them here.`;
}

/** Download the PGN of a Lichess link (CORS is open on Lichess's API). */
export async function fetchLichess(src, fetcher = fetch) {
  let res;
  try { res = await fetcher(src.url, { headers: { Accept: 'application/x-chess-pgn' } }); } catch { throw Object.assign(new Error('Couldn\u2019t reach Lichess. Are you online?'), { offline: true }); }
  if (res.status === 404 || res.status === 403) throw new Error(`Lichess didn\u2019t give this ${src.what}. Is it public, and is the link right?`);
  if (res.status === 429) throw new Error('Lichess asks to wait a minute before the next download. Try again soon.');
  if (!res.ok) throw new Error(`Lichess answered with an error (${res.status}). Try again later.`);
  return res.text();
}

// ------------------------------------------------------------------ input ---
/**
 * Pasted text → { links: [Lichess sources], notes: [messages], text: what remains to read as PGN }.
 * Several links (one per line) are all read.
 */
export function sortInput(text) {
  const lines = String(text || '').split(/\r?\n/), links = [], notes = [], rest = [];
  const urlish = (l) => /^(?:https?:\/\/|www\.)\S+$|^[a-z0-9-]+(\.[a-z0-9-]+)*\.(org|com|net|de|nl|info)\/\S*$/i.test(l);
  for (const raw of lines) {
    const l = raw.trim();
    if (l && urlish(l) && !l.startsWith('[')) {
      const li = lichessSource(l);
      if (li?.error) notes.push(li.error);
      else if (li) { if (!links.some((x) => x.url === li.url)) links.push({ ...li, link: l }); }
      else notes.push(otherSite(l));
    } else rest.push(raw);
  }
  return { links, notes, text: rest.join('\n') };
}
/** A position on its own (FEN) instead of a game? */
export const isFen = (text) => /^\s*([pnbrqkPNBRQK1-8]+\/){7}[pnbrqkPNBRQK1-8]+(\s+[wb](\s+\S+){0,4})?\s*$/.test(String(text));
