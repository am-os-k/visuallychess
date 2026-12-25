# What's new in visuallychess

<!--
How this file works (read by tools/changelog.mjs; build.mjs puts it in the app, Settings → Version):
- Newest first. Each version is the date it went live: "## 2026.12.17"; a second release on the same day
  is "## 2026.12.17.2". The top version is the app's version number.
- One short line per change, "- " first, in plain words for the people who use the app (no code names).
- A change that isn't live yet goes under "## Next" at the top (a feature branch, the beta). The beta
  shows those lines; the live site never does. A release (beta to live, README "Beta first, live in
  batches") runs `node tools/changelog.mjs release` on the beta, which turns "## Next" into today's version.
-->

## 2026.12.25
- Blind storm and Blind streak: you now have 3 lives, shown as three blindfolded knights. A wrong move costs one, shows you the right move and goes on to the next puzzle (in Blind streak when you press Next puzzle); the third ends the run. On the result, click a red ✗ to see a puzzle you missed on the board. Your old high scores stay.
- With the on-screen keypad on (phones), the Show solution and Next puzzle buttons now sit above the keypad, so you don't have to scroll down to them. The same goes for Skip, Stop and Next puzzle in Blind storm and Blind streak.
- Memorisation has folders. The famous games are in the folder Memorisation; make your own folders for other games. Each folder has its own Games to learn and Memorised games. Your own folders keep the order in which you added the games, or you can sort them by length.
- New folder: paste the link of a Lichess study and all its games go in, without comments and side lines. You can now have 1,000 games of your own (was 500).
- On computers Memorisation has its own place in the menu at the top, next to Drills (which was called More). On phones both are under More.

## 2026.12.20
- Use visuallychess as an app: steps for Brave on a Mac and on Windows, and a note that Firefox on a Mac can't install it (use Safari, Chrome, Edge or Brave instead).
- Settings → Advanced now shows up with an ad blocker too: uBlock Origin and similar blockers hid it because of its name.
- Diagonals drill: the first 5 squares of a run are never on the edge of the board, and after that only about 1 in 20.
- Diagonals and Knight: all squares now give a point for every right square, so your score grows as you go. Their high scores start afresh.
- Knight: journey: a journey now scores the length of the shortest route, less a point for every extra jump you take (at least 1 point). Its high score starts afresh.
- New here? Visualisation tactics now starts at 2 hidden plies and Opening visualisation at games of 5–6 plies (White and Black together), so your first puzzles are the easiest ones. If you've used the site before, your settings stay as they are.
- Every page and drill now has its own link to share or bookmark, such as visuallychess.org/install or visuallychess.org/knight-moves. The address bar shows the link of the page you're on.

## 2026.12.18.5
- When every puzzle of a mode is downloaded and you're running out of new ones near your rating, the app now tells us (just the mode and rating), so we can add puzzles there.

## 2026.12.18.4
- New address: visuallychess.org. The old address sends you there, and if you have progress stored on it, it first shows how to take it along (a backup file, or logging in with Lichess).

## 2026.12.18.3
- Page guides: no popup on the Settings page, and none while you're logged in with Lichess (the ? still shows them, and Settings → Page guides brings them back).

## 2026.12.18.2
- Privacy: the app now counts anonymously how much it is used (once a day, no ID and no IP address kept). See Settings → Privacy.

## 2026.12.18
- Home → Send feedback: tell us about a bug, a wish or an idea. Your email address is optional, only for an answer.

## 2026.12.17.3
- Page guides: every page explains itself in a popup the first time you open it, instead of the short tips at the top. The ? on each page shows it again.
- Visualisation tactics, Opening visualisation, Blind tactics, Endgames and Games: the same explanation at the bottom of their settings.

## 2026.12.17.2
- Settings: the version number with what's new, and an Advanced section where you can try the beta version.

## 2026.12.17
- Menus: Visualisation (Visualisation tactics and Openings) and Blind tactics (Blind tactics, Blind storm and Blind streak) are now drop-downs, and Home is grouped the same way.
- Memorisation: Stockfish's evaluation of every position in the 23 games shows at once, with no waiting.
- Puzzles: the line after your move (wrong move, best move, hints) now sits above the move box, so you see it on a phone without scrolling.

## 2026.12.14
- Settings: a switch to hide ratings and high scores.
- Endgames: the positions now come from the endgame puzzles you have downloaded, so there are many more, each with a short Stockfish note.

## 2026.12.13
- Smaller downloads: puzzles come in parts, and the next part loads as you play. Stockfish loads the first time you use it.
- Blind tactics, Blind storm and Blind streak have puzzle sets of their own.
- Maia and Stockfish load from jsDelivr, an open-source download service, with this site as the fallback.
- First visit: moving by clicking two squares is on; dragging is on only without a touch screen.

## 2026.12.12
- Tactics: new Blind tactics, and Tactics is now called Visualisation tactics.
- A Rated / Casual switch in Visualisation tactics, Blind tactics and Openings.
- New Home and About pages, and a page on using visuallychess as an app.

## 2026.12.11
- Tactics: Blind storm and Blind streak.
- More → Memorisation: learn 23 famous games by heart, or add your own.
- The Stats and Settings icons take you back to where you were when you press them again.

## 2026.12.10
- Openings: more short opening puzzles.

## 2026.12.09
- Games against Maia: four ways to play (round pieces, hidden pieces, legal moves, keyboard), each with its own rating.
- More: five drills (coordinates, square colours, diagonals, bishop moves and knight moves).
- Openings: 5, 6, 7 and 8 plies each have their own rating.

## 2026.12.07
- The on-screen keypad is on by default on phones, and works in endgames and games against Maia too.

## 2026.12.06
- Log in with Lichess to sync your progress between your devices.
- Thumbs up or down after puzzles and endgames.

## 2026.12.05
- Settings for each section, and new Home and About pages.

## 2026.12.04
- A bigger puzzle set from Lichess's own analysis: about 87,000 tactics and 17,000 opening puzzles.
- Move pieces by dragging or by clicking two squares.

## 2026.12.03
- visuallychess: the first public version.
