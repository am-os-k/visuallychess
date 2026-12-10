// Parked features. visuallychess focuses on blindfold play and visualisation; these parts are
// switched off for now but kept complete, so any of them comes back by setting it to true here
// and rebuilding (`node build.mjs …`). Stored progress and settings for them are never deleted.
//
// In index.html, elements marked data-feature="name" (several names = all must be on) get the
// class "parked" (not shown) when a switch is off; build.mjs leaves out their data files and the
// web hosts they would contact.
//
// A switch set to 'test' is on only where test features are switched on for this browser: open the
// site once with ?test=1 (?test=0 switches them off again) or tap the title of the About page five
// times (that works inside an installed app too). Used to try a new feature on the live site first.
export const FEATURES = {
  // More → Memorisation: famous miniatures (public/games.json) and games you add yourself, learnt by
  // heart (src/memo.js, src/pgn.js). Back in December 2026 with a curated set.
  miniatures: true,
  // Endgame → Speed: converting on a clock (premoves, your game's time) and
  // "From your bullet games". The Endgame tab is then blindfold only.
  speedEndgames: false,
  // Loading someone's Lichess / Chess.com games: Opening settings → My games (puzzles from the
  // openings you play) and the bullet-game scan. Could come back with "Log in with Lichess".
  gameImport: false,
  // Games → Play Maia on a clock: Lichess-style time controls (1+0 … 30+20), each with its own rating,
  // and Maia taking a human-like time per move (src/timecontrol.js). Parked December 2026: untimed only.
  maiaClock: false,
  // Games → Play Maia with the board visible (its own rating). Parked December 2026: blindfold only.
  maiaBoard: false,
  // Settings → Lichess account: "Log in with Lichess" (src/lichess.js, lichess-login.html) and sync
  // between devices (src/sync.js, sync/). Tested on the live site behind the test switch, on for
  // everyone since December 2026.
  lichessLogin: true,
};

const TEST_KEY = 'bt.v1.test';
/** Are test features switched on in this browser? */
export function testFeatures() {
  try { return typeof localStorage !== 'undefined' && localStorage.getItem(TEST_KEY) === '1'; } catch { return false; }
}
export function setTestFeatures(on) {
  try { if (on) localStorage.setItem(TEST_KEY, '1'); else localStorage.removeItem(TEST_KEY); } catch { /* storage off */ }
}
/** Is this one feature on here? */
export const isOn = (name) => FEATURES[name] === true || (FEATURES[name] === 'test' && testFeatures());

/** Is every feature named in a data-feature value ("a b") switched on? */
export const featureOn = (names) => String(names || '').split(/\s+/).filter(Boolean).every(isOn);

/** Hide the parts of the page that belong to switched-off features (they stay in the page, so the
 *  code that fills them keeps working). */
export function parkFeatures(root = document) {
  for (const el of root.querySelectorAll('[data-feature]')) el.classList.toggle('parked', !featureOn(el.dataset.feature));
}
