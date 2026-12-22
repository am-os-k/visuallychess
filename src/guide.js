// Page guides (December 2026): a popup that explains a page the first time you open it, with a line
// on that page's own settings. They replaced the one-line tips at the top of the pages. The ? button
// on each page (class guide-btn) opens its guide again, and Settings has a button that shows them all
// again. Home has none: its cards explain the sections.
// No guide opens by itself on Settings, nor anywhere for someone logged in with Lichess (they have
// used the app before, on another device or address), unless they asked for the guides again there.
// settings.guides = { off: true once "Don't show page guides" is pressed, seen: { train: 1, … },
// again: true after Settings → "Show the page guides again" (then logged in too) }.
import { $ } from './util.js';

const SLIDERS = '<svg class="inline-ico" viewBox="0 0 24 24" width="16" height="16" aria-label="settings icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h9.5M18.5 7H20M4 17h1.5M10.5 17H20"/><circle cx="16" cy="7" r="2.5"/><circle cx="8" cy="17" r="2.5"/></svg>';
const list = (...items) => `<ul>${items.map((t) => `<li>${t}</li>`).join('')}</ul>`;
const setLine = (what) => `<p class="guide-set"><b>Settings</b> ${SLIDERS}: ${what}</p>`;

// One guide per page name (showTab's names). Home, About and the install page explain themselves.
export const GUIDES = {
  train: { title: 'Visualisation tactics', body: () => `
    <p>A Lichess puzzle, but the board stops a few moves early. The moves that lead up to the puzzle are shown in the move list.</p>
    ${list(
      'Play those moves through in your head, then find the winning move in the position you now picture.',
      'Type it, or play it on the board as if the listed moves had been made. The board itself doesn\'t move: your opponent\'s replies appear in the list, and you keep going until the puzzle is solved.',
      'A wrong move counts as a miss for your rating. You can keep trying, or tap Show solution.')}
    ${setLine('how many plies are hidden (a ply is one move of one side, and each number has its own rating), difficulty, the share of middlegame and endgame puzzles, themes and openings, and rated or casual.')}` },
  opening: { title: 'Opening visualisation', body: () => `
    <p>A Lichess puzzle from the opening, and the whole game from move 1 up to it is shown in the move list.</p>
    ${list(
      'Play the game through in your head until one side makes a mistake, then find the move that punishes it in the position you now picture.',
      'Type it, or play it on the board as if the listed moves had been made. The board shows the starting position, an empty board or nothing at all: your choice. It doesn\'t move: your opponent\'s replies appear in the list, and you keep going until the puzzle is solved.',
      'A wrong move counts as a miss for your rating. You can keep trying, or tap Show solution.')}
    ${setLine('the board view, how many plies the games last (a ply is one move of one side), skipping unusual openings, difficulty, themes and openings, and rated or casual. Each board view and game length has its own rating.')}` },
  blind: { title: 'Blind tactics', body: () => `
    <p>A normal Lichess puzzle on a full board, until you make your first move: then the pieces disappear and only the last move stays marked.</p>
    ${list(
      'Keep the position in your head and play the solution to the end, by typing or on the empty board.',
      'Blind tactics has its own rating: the green line in Stats.')}
    ${setLine('difficulty, the mix of opening, middlegame and endgame puzzles, themes and openings, which side you solve for, and rated or casual.')}` },
  storm: { title: 'Blind storm', body: () => `
    <p>As many puzzles as you can solve in 3 minutes. The clock starts with your first move.</p>
    ${list(
      'In every puzzle the pieces disappear after your first move, as in Blind tactics.',
      'You have 3 lives: a wrong move costs one, shows you the right move and goes on to the next puzzle. The third ends the run.')}
    <p>Your best score, and the average of your last 10 runs, are in Stats.</p>` },
  streak: { title: 'Blind streak', body: () => `
    <p>Puzzles that get harder as you go, with no clock.</p>
    ${list(
      'In every puzzle the pieces disappear after your first move.',
      'You have 3 lives: a wrong move costs one and shows you the right move; go on with Next puzzle when you\'re ready. The third ends the streak.',
      'You may skip one move per run.')}
    <p>Your best streak is in Stats.</p>` },
  endgames: { title: 'Endgames', body: () => `
    <p>Win a winning endgame blindfold, against Stockfish or Maia.</p>
    ${list(
      'Study the position for as long as you like. When you make your first move, the pieces disappear and only the last move stays marked.',
      'Play on until you win. If the win slips to a draw or a loss you\'re told at once, and you can retry that move, see the best move or start the position again. Show pieces lets you peek until your next move.')}
    ${setLine('difficulty (how big the advantage is), kind of ending, number of pieces, technique drills such as king and rook against king, and your opponent: Stockfish (best defence) or Maia (human-like).')}` },
  games: { title: 'Games against Maia', body: () => `
    <p>Whole games against Maia, a neural network that plays like a human of your level. Pick a mode, then Start a game:</p>
    ${list(
      '<b>Round pieces</b>: every piece is a plain stone that only shows its colour.',
      '<b>Hidden pieces</b>: an empty board, only the last move is marked.',
      '<b>Legal moves</b>: no board, a button for each move you can play.',
      '<b>Keyboard</b>: no board, you type your moves.')}
    <p>Each mode has its own rating, and Maia plays at it.</p>
    ${setLine('your colour, rated or casual, and Maia\'s rating.')}` },
  memo: { title: 'Memorisation', body: () => `
    <p>Learn games by heart: famous short ones, or your own.</p>
    ${list(
      'The folder Memorisation has the famous games. Each folder has its Games to learn and its Memorised games.',
      'Open a game and browse it move by move (▶ Play runs through it for you) until you know it.',
      'Then switch to From memory and play every move, for both sides. Show move helps when you\'re stuck.',
      'Your first run without a mistake moves the game up to Memorised games.')}
    <p>Add your own games with <b>+ Add a game</b>: paste a PGN, a list of moves or a Lichess link, or open a PGN file. <b>+ New folder</b> makes a folder of your own: paste the link of a Lichess study there and all its games go in (main lines only). You can have 1,000 games of your own in all.</p>` },
  drills: { title: 'Drills', body: () => `
    <p>One-minute drills for the board itself, with no coordinates to lean on: find and name squares, tell light squares from dark ones, and trace diagonals and the routes of bishops and knights.</p>
    ${list(
      'Pick a drill in the menu at the top (Drills, or More on a phone), or on Home. Each one explains itself above its Start button, with its options.',
      'Your best scores and your average are in Stats.')}` },
  stats: { title: 'Stats', body: () => `
    <p>Your progress in every section.</p>
    ${list(
      'Ratings work like Lichess puzzle ratings (Glicko-2). A ? after a rating means it\'s still settling.',
      'The charts show how your ratings move; the tables show your best scores and how you do per puzzle theme.',
      'Your results are kept in this browser only. Save a backup now and then (Settings → Backup &amp; other devices), or log in with Lichess in Settings to sync them between your devices.')}
    <p>Rather train without the numbers? Settings → Hide ratings and high scores.</p>` },
  settings: { title: 'Settings', body: () => `
    <p>Settings for the whole app:</p>
    ${list(
      '<b>Board &amp; input</b>: board colours, coordinates, and how you enter moves. Typing always works; clicking two squares, dragging and an on-screen keypad for phones you switch on or off here.',
      '<b>Ratings &amp; high scores</b>: hide them to train without the numbers.',
      '<b>Stockfish</b>: how many of its best lines you see after a puzzle, endgame or game.',
      '<b>Lichess account</b>: log in to sync your progress between your devices.',
      '<b>Backup &amp; other devices</b>: save your progress to a file, or move it to another device.')}
    <p>Each section's own settings sit behind the sliders ${SLIDERS} on its page. <b>Page guides</b>, near the bottom, shows all these guides again.</p>` },
};

/** A page's guide as HTML ('' for a page without one): also the "Explanation" fold at the bottom of a
 *  section's settings (main.js setTune). */
export const guideHtml = (key) => GUIDES[key]?.body() || '';

const NO_AUTO = new Set(['settings']);   // pages whose guide opens only from their ?

/** ctx: { settings, save() (plain save, for the seen marks), saveChoice() (a choice of the user),
 *  loggedIn() (logged in with Lichess) }.
 *  Browsers driven by test software (navigator.webdriver) get no guides by themselves, so the tests
 *  of other features aren't covered by a popup; the ? buttons still work there. */
export function initGuide(ctx) {
  const S = ctx.settings;
  const state = () => {
    if (!S.guides || typeof S.guides !== 'object') S.guides = {};
    if (!S.guides.seen || typeof S.guides.seen !== 'object') S.guides.seen = {};
    return S.guides;
  };
  const pop = $('guide-pop');
  let openKey = null, before = null;   // before: where the focus goes back to on closing

  function open(key) {
    const g = GUIDES[key];
    if (!g) return false;
    before = document.activeElement;
    openKey = key;
    $('guide-title').textContent = g.title;
    $('guide-body').innerHTML = g.body();
    $('guide-off').hidden = !!state().off;
    pop.hidden = false;
    $('guide-body').scrollTop = 0;
    $('guide-ok').focus({ preventScroll: true });
    return true;
  }
  function close() {
    if (pop.hidden) return;
    pop.hidden = true;
    openKey = null;
    if (before && document.contains(before) && before.focus) before.focus({ preventScroll: true });
    before = null;
  }
  // A page was opened: its guide, if this browser hasn't had it yet
  function pageShown(key) {
    const st = state();
    if (st.off || st.seen[key] || !GUIDES[key] || NO_AUTO.has(key) || navigator.webdriver) return;
    if (!st.again && ctx.loggedIn?.()) return;
    if (!pop.hidden) return;   // one at a time
    st.seen[key] = 1;
    ctx.save();
    open(key);
  }
  function turnOff() { state().off = true; ctx.saveChoice(); close(); }
  // Settings → Page guides: each page shows its guide again the next time you open it
  function reset() { const st = state(); st.off = false; st.seen = {}; st.again = true; ctx.saveChoice(); }

  // The page behind may still move the focus (a puzzle that starts puts it in its move box): keep it
  // in the popup, and give it to that element once the popup closes.
  document.addEventListener('focusin', (e) => {
    if (pop.hidden || pop.contains(e.target)) return;
    before = e.target;
    $('guide-ok').focus({ preventScroll: true });
  });
  $('guide-ok').onclick = close;
  $('guide-x').onclick = close;
  $('guide-off').onclick = turnOff;
  pop.addEventListener('click', (e) => { if (e.target === pop) close(); });   // a tap outside the card
  // While the popup is open, keys are for it alone (no puzzle, drill or menu shortcuts behind it);
  // Enter and Space still press the focused button.
  window.addEventListener('keydown', (e) => {
    if (pop.hidden) return;
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Tab') {   // keep the focus inside the popup
      const f = [...pop.querySelectorAll('button:not([hidden])')];
      const i = f.indexOf(document.activeElement);
      if (e.shiftKey ? i <= 0 : i === f.length - 1) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); }
    }
  }, true);
  return { open, close, pageShown, reset, isOpen: () => !pop.hidden, get openKey() { return openKey; } };
}
