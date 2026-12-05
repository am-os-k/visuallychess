// Parked features. visuallychess focuses on blindfold play and visualisation; these parts are
// switched off for now but kept complete, so any of them comes back by setting it to true here
// and rebuilding (`node build.mjs …`). Stored progress and settings for them are never deleted.
//
// In index.html, elements marked data-feature="name" (several names = all must be on) get the
// class "parked" (not shown) when a switch is off; build.mjs leaves out their data files and the
// web hosts they would contact.
export const FEATURES = {
  // Games → Miniatures: famous short games, Browse then Memory (src/games.js, public/games.json).
  // Waiting for a curated set of really good miniatures.
  miniatures: false,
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
};

/** Is every feature named in a data-feature value ("a b") switched on? */
export const featureOn = (names) => String(names || '').split(/\s+/).filter(Boolean).every((n) => FEATURES[n]);

/** Hide the parts of the page that belong to switched-off features (they stay in the page, so the
 *  code that fills them keeps working). */
export function parkFeatures(root = document) {
  for (const el of root.querySelectorAll('[data-feature]')) el.classList.toggle('parked', !featureOn(el.dataset.feature));
}
