# visuallychess (app)

Chess visualisation training: blind tactics, opening visualisation, blindfold endgames and blindfold games
against Maia. Future address: visuallychess.org.

Static web app (PWA). No accounts needed, no cookies, no tracking: only an anonymous daily usage count (see
"Usage counts"). The only server code is the small sync function (`sync/`): sync for people who log in with
Lichess, the usage counts, and the messages sent with Home → Send feedback (mailed to the owner once a day).

## Parked features

To keep the app focused on blindfold chess and visualisation, some finished parts are switched off in
`src/features.js` (one line each). Their code, tests and data files stay in the repository, and nobody's
stored progress or settings for them is deleted. To bring one back: set it to `true`, rebuild, done.

| Switch | What it is | Why parked |
| --- | --- | --- |
| `miniatures` | Games → Miniatures: Browse a famous short game, then play it from Memory; Memorised list (`src/games.js`, `public/games.json`) | Comes back once there is a curated set of really good miniatures |
| `speedEndgames` | Endgame → Speed: converting on a clock, and "From your bullet games" | Off-focus: the Endgame tab is blindfold only (puzzle endings and drills, vs Stockfish or Maia) |
| `gameImport` | Loading a player's Lichess / Chess.com games: Opening settings → My games, and the bullet-game scan | Could come back together with "Log in with Lichess" |
| `maiaClock` | Games vs Maia on a clock: Lichess time controls 1+0 … 30+20, one rating each, Maia taking a human-like time (`src/timecontrol.js`) | December 2026: didn't work well enough and cluttered the page; games are untimed |
| `maiaBoard` | Games vs Maia with the board visible (its own rating) | December 2026: not what the app is for; games are blindfold |

A switch can also be `'test'`: then the feature is only on in browsers where **test features** are switched
on, to try it on the live site first. Switch them on with `?test=1` in the address (`?test=0` = off) or by
tapping the title of the About page five times (works inside an installed app, which has its own storage).

No feature is on test right now. `lichessLogin` (Log in with Lichess + sync, below) was tested this way and has
been on for everyone since December 2026.

## Log in with Lichess

`src/lichess.js`, `lichess-login.html` (+ `src/login-page.js` → `dist/lichess-login.js`), test `test-login.mjs`.
OAuth 2 authorization code with PKCE (S256); Lichess needs no app registration or secret (client id
`visuallychess`) and the app asks for **no scopes**: the login only gives the username (`/api/account`).

- The page goes to `lichess.org/oauth` and comes back to `lichess-login.html`, which swaps the code for a key
  (`/api/token`) and returns to the app. Same in browser tabs and installed apps: on the iPhone home-screen app
  and the Mac Dock app the login stays inside the app (tested December 2026). Other tabs hear about a login or
  log out through localStorage (`bt.v1.lichess`) and a BroadcastChannel (`vc-lichess`).
- Tried and dropped: a window of its own for installed apps (`window.open`, first a blank page sent on to Lichess,
  then Lichess's address directly with `noopener`). Safari's app windows sent `Origin: null` and Lichess refused
  the login with "Cross origin request forbidden".
- The key is kept in `bt.v1.lichess` only (never in settings, progress or backups); tokens last about a year
  and can't be renewed silently. The app checks it against `/api/account` at most once a day (401 → logged
  out with a note); Log out also revokes it (`DELETE /api/token`).
- Not testable in the claude.ai preview (the login button is disabled there): Lichess must return to the real site.

How it works: elements in `index.html` marked `data-feature="name"` (several names = all must be on) get the
class `parked` (hidden) at startup; `src/endgame.js` treats every game as blindfold when `speedEndgames` is
off, `src/play.js` shows only Play Maia when `miniatures` is off, and `src/main.js` doesn't start the
miniature module. `build.mjs` leaves parked data files out of `dist/` and the offline cache (`games.json`) and
drops the hosts of parked features from the Content-Security-Policy (lichess.org and api.chess.com, used only
for game imports). `node test-lean.mjs` checks the parked state; the other tests skip parked parts, except `test-mini.mjs` and
`test4.mjs` (bullet-game scan), which need their switches on.

## Pages and settings (December 2026)

- **Home** (house icon) is the first page on a first visit: a line about the app, one box per section, and a link
  to **About**, which isn't in the menu. After that the app opens on the page used last (`bt.v1.tab` in
  localStorage).
- **Links to a page** (`src/links.js`, test `test-links.mjs`): `visuallychess.org/install`, `/knight-moves`,
  `/blind-storm` … open the app on that page or drill, also on a first visit (with that page's guide). One name per
  page (`PAGE_LINKS`) and per drill (`DRILL_LINKS`); `/stats` is the app's Stats page, and the private
  usage page is `/statistics` (statistics.html, stats.html until the links came). build.mjs writes a copy of
  index.html per name (`LINK_FILES`: install.html … plus a few
  American spellings) next to index.html: statichost and GitHub Pages both serve `/install` from `install.html`,
  and in the same folder the app's relative files load as from index.html (git keeps identical files once).
  sw.js answers these addresses with its cached index.html (offline too). `showTab` keeps the address bar on the
  page you're on (`history.replaceState`: no history entries, so the back button still leaves the site), so
  copying the address shares that page; Home has no name, and an address without one opens the page used last.
  A `#name` (also the code's names, American spelling, short forms) opens its page too but is never shown; it
  is how the claude.ai preview can be opened on a page (`…/artifact/<id>#knight-moves`), and in a frame the
  address is left alone. The forwarding of the other addresses keeps the path (`homeUrl` in `src/address.js`).
- Home, About, Stats and Settings have no board (`.layout.noboard`).
- Each training section has its own settings behind the sliders icon at the top of its panel (`setTune` in
  main.js): Tactics (hidden plies, middlegame share, difficulty, blunderer rating, side, themes, game info),
  Opening (board view, game length, unusual openings, difficulty, side, the opening filter, game info), Endgame
  (winning endings with Easy +8 or mate / Medium +4 to +8 / Hard +2 to +4, drills that start at once, opponent,
  arrow, position info) and Games (colour, rated/casual, Maia's rating, arrow, recent games). Open, they replace
  the move list and buttons; on phones the board too. Settings is for general things: board and input,
  Stockfish lines, backup, privacy.
- While solving there are no instructions (the move box names the side to play) and no game info unless it is
  switched on; after a puzzle its info is always shown.
- Arrows drawn with the right mouse button go away with the next left click anywhere (`src/board.js`).
- Round 2 (same week): while a section's settings are open its top strip reads "Settings · N puzzles" (or
  positions) and stays at the top. Tactics and Opening both filter by themes, openings and blunderer rating,
  each mode with its own choice (`FK` in main.js: `themes` / `tOpenFilter` / `bmin`–`bmax` for Tactics,
  `oThemes` / `openFilter` / `oBmin`–`oBmax` for Opening); themes and openings are folded. The filter note sits
  at the top of the settings, and below the moves only with game info on. Opening training has no side
  filter (the length decides it). General settings: right-click arrows and automatic queen promotion, both off
  by default (off: a promotion typed without its piece is asked for, `notationPrefs` in notation.js). Esc
  closes settings. Endgames: Stockfish by default, no tablebase (the app contacts no other site), illegal
  moves counted. Stats: no recent puzzles, no ply filter for themes. The top bar is sticky; on phones it
  slides away while scrolling down. The logo is the blindfolded knight of the app icon.
- Round 3: "Puzzle themes" shows the chosen themes with Clear right above the chips (like the openings);
  Tactics never start from the initial position (`p.ply > h` in `pool`: those games are opening training);
  blindfold endgames: Stockfish always 1.2 s per move (no speed choice); the knight lost its eye, nostril
  and mouth (header, `public/icon.svg`, the PNG icons rendered from it with headless Chrome).
- Round 4: on phones the knight replaces the house icon (one `<symbol id="knight">` in `index.html` for both
  uses); the icons are now `knight-180/192/512.png` (`make_icons.mjs`), new names so no cache keeps the old
  ones (home-screen and Dock icons are copied once by iOS/Safari: re-add or change them there). The move
  inputs of every section say which side you play ("Black to move, e.g. Kd4"); endgame and game move
  lists stay hidden until the first move (no lone "49. …"). Updates: `sw.js` still installs a new version
  in the background and takes over; `registerOffline` notices the takeover (`controllerchange`, not on
  a first visit), puts a blue dot on the settings gear and a "New update ready: tap to load it" box on
  top of Settings that reloads. The app also checks for an update when it comes back to the front (at
  most every 10 minutes) and hourly while open.

## Drills (December 2026)

The **Drills** tab (on phones **More**, see Menu below) opens a drop-down of five short drills (`src/drills.js`,
`#pane-drills`). Each has its few options on its start screen, a brief description and Start (Enter starts
on a computer). Squares are typed (a letter then a number, no Enter) or tapped on the a–h / 1–8 buttons;
there is no text box, so phones never open their keyboard.

- **Coordinates:** like Lichess's coordinate trainer, on a board without coordinates (show pieces off by
  default). Find square: the square is named on the board (the next one small), click it. Name square: a
  square lights up, enter its name. White / Random (default) / Black side; a line under the board says which
  side you play once a run has started. High scores are kept per side (`coord:find:white`, …).
- **Square colours:** light or dark (← / →, or a white and a black box). A wrong answer costs a point so
  guessing doesn't pay.
- **Diagonals:** both diagonals through a square, end to end, either order (corners left out).
- **Bishop moves:** the square(s) a bishop passes through between two squares of one colour (pairs on one
  diagonal left out; one box stays empty when there is only one); one time in ten the colours differ and
  the answer is Impossible!. Next / Impossible!; a wrong answer shows the right one for a moment.
- **Knight moves:** All squares (every jump from a square, then Next; a missed one is shown) or Journey (from
  one square to another, any route; ⌫ takes back a jump).

Every drill has 1:00 or ∞ (untimed practice: no clock and no bar at all). Only 1:00 runs that run to the
end are saved, as `progress.drills` entries `{ u, t, d, s, m }` (drill key such as `coord:find:black` or
`knight:path`, score, mistakes); they merge, back up and sync like other results. The best is the drill's
high score: Stats → Drills (best, average of the last 10, runs; coordinates runs from before the per-side
scores show as "either side"). Test: `test-drills.mjs`.

## Memorisation: folders (December 2026)

Memorisation (`src/memo.js`, page `memo`) opens on its folders: **Memorisation** (the built-in games of
`public/games.json`) and your own, not nested. Every folder has **Memorised games** and **Games to learn**; a
game's first perfect run moves it from one to the other, and games can be added to every folder. The
Memorisation folder is sorted by length; your own keep the order of adding (their `t`), or By length per folder
(`settings.mmLength`, on this device). **New
folder** takes a name and, if you like, something to fill it with; the link of a Lichess study, also of one of
its chapters, brings all chapters with moves, main lines only (Lichess is asked for the PGN without comments
and variations, and `src/pgn.js` drops them anyway). The browser fetches it from Lichess directly.

- Stored as logs, so older builds and the sync server carry them along (no MODEL change): `folders[]`
  `{ u, t, f, n }` (f: the folder's id; renaming adds an entry, the latest counts) and `f` on the entries of
  `mygames[]`. A game without a folder that exists is shown in Memorisation; a build from before the folders
  shows all games in one list and keeps `f`, so going back and forth loses nothing.
- Deleting a folder puts its id in `del[]`: `mergeProgress` then drops its entries and every game with that `f`.
- Limit: `MAX_MINE` (memo.js) = 1,000 own games in all folders together. A 40-move game takes ~0.5 KB, so
  1,000 are ~0.5 MB: ~10% of a browser's ~5 MB (main.js `save()`) and of the sync function's `MAX_BODY`. A
  package above `COMPACT_BYTES` (400 kB, ~800 games) makes the server ask for a combined copy once; the
  games themselves are sent once (`hasGames` in sync.js), not again with the syncs of the next 10 minutes.
- Tests: `test-memo.mjs`, `test-sync.mjs` (a folder on two devices).

## Menu: Visualisation and Blind tactics drop-downs (December 2026)

The tab bar: Home, **Visualisation** ▾ (Visualisation tactics, Opening visualisation), **Blind tactics** ▾
(Blind tactics, Blind storm, Blind streak), Endgame, Games, **Memorisation**, **Drills** ▾, Stats, Settings. Below 1000 px (phones,
narrow windows) there is no room for a Memorisation tab: Drills is called **More** there, with Memorisation on
top of its menu (`memoTab` in main.js, "Memorisation tab" in app.css). Until December 17 2026 Tactics was one drop-down and Opening a tab of its own. With a mouse the
drop-downs open on hover; a click on Visualisation opens Visualisation tactics (`train`), a click on Blind
tactics opens Blind tactics (`blind`), a click on Drills or More only its menu; a tap or Enter/Space opens a menu.
The tab stays marked while one of its pages is open (`TAB_OF` in main.js). Up to 600 px wide the tabs say
"Visualise" and "Blind" (`.lbl-short`), and the home icon replaces the name. Home has one card per group.

## Blind tactics: Blind storm and Blind streak (December 2026)

**Blind storm** and **Blind streak** (`src/runs.js`, `#pane-runs`, pages `storm` and `streak`), under the
Blind tactics drop-down.

Lichess's Puzzle Storm and Puzzle Streak, played blind: each puzzle starts on a normal board, the
opponent's last move is played, you make your first move with the pieces in view, and from then on the
pieces are hidden (last move marked, the opponent's reply as an arrow if that setting is on). Both modes give
3 lives: a wrong or impossible move costs one, shows the right move (pieces back, green arrow) for a moment
and goes on to the next puzzle; the third ends the run (storm: no time penalty). Missed puzzles open on the
analysis board from the result list. Storm: 3:00 from your first move, one colour per run. Streak:
no clock, one skip per run (plays the move you're stuck on, as on Lichess), kept over a reload
(`bt.v1.streak`). The difficulty follows Lichess's own curves exactly (lila `StormSelector.scala`: 137
puzzles from ~1050 to ~2500; `PuzzleStreak.scala`: 149 from ~1050 to ~2800). Puzzles come from their own
pool (`br`, see Blind pools below), all with at least two moves of yours; fresh ones first (not among the
last 3,000 storm/streak puzzles on this device, `bt.v1.runseen`).
Speed as on Lichess: the opponent's moves come at once (storm: its last move and every reply; streak:
the reply at once, its last move after 250 ms, and the solved position shows its pieces for 450 ms).

Finished runs are `progress.pzruns` entries `{ u, t, m: 'storm' | 'streak', s, end, hi }` (a log older
builds and the sync function carry along, so no MODEL change). A storm you leave or stop doesn't count.
Stats → Blind storm & streak: best, best this week, average of the last 10, runs. Test: `test-runs.mjs`.

## Tactics: Visualisation tactics and Blind tactics (December 2026)

**Visualisation tactics** (page `train`, the hidden-plies tactics, called "Tactics" before) and **Blind
tactics** (page `blind`), each the first page of its drop-down (see Menu above). Blind tactics is a third mode of the
puzzle pane (`trainMode = 'blind'` in main.js, next to `tactics` and `opening`): the Lichess puzzle itself,
no hidden plies. The board shows the position before the opponent's last move, plays that move after
400 ms (a move typed sooner shows it at once), you make your first move with the pieces in view, and from
then on the pieces are hidden (`.cg-wrap.blind`): the board follows the real position, only the last move
is marked, plus the opponent's reply as an arrow (the Games setting `oppArrow`); the reply comes at once.
A wrong move is a miss (rated as a loss) and you try again, as in Visualisation tactics; Show solution,
Next, votes and the analysis board work as there. Puzzles: its own pool (`bt`, see Blind pools below), at
least two moves of yours (runs.js `eligible`). Its own settings (`FK.blind`: `bDiff`, `bRmin`/`bRmax`,
`bSide`, `bThemes`, `bOpenFilter`, `bBmin`/`bBmax`, `bInfo`; first taken over from Tactics once, `bSplit`)
and, instead of the middlegame share, a **phase mix** (`bMix { lo, hi }`, one slider with two dots, left
to right: opening up to `lo`, middlegame from `lo` to `hi`, endgame from `hi`; default 10 / 70 / 20, Lichess's own
`opening` / `middlegame` / `endgame` tags; `Puzzle.ph`). A phase with no fresh puzzles left is filled by the
others, the bigger share first.

One rating, track `"blind"` in `progress.attempts` (`BLIND_TRACK`, Glicko-2 like the others). A puzzle is
rated once in Blind tactics even if it was played in Visualisation tactics or Opening, and the other way
round (`deriveRatings` keeps a separate puzzles-seen list for the blind track; main.js `seen` / `seenB`).
Fresh puzzles first: not played in Blind tactics in its current round. Stats → Tactics: a "Blind
tactics" row and a green line (`BLIND_COLOR`) beside the blue-to-red hidden-plies lines; the Overview
names it. Older builds keep the results (attempts are a known log; no MODEL change) and only label the
track oddly in their Overview until they update.
Test: `test-blind.mjs`.

### Blind pools (December 2026)

Blind tactics, Blind storm and Blind streak have puzzle pools of their own, so playing blind never uses up
a visualisation puzzle (which needs clean moves before the blunder; the blind modes only show the last
move). Both are picked at random (fixed seed) from the Lichess puzzle database by `tools/blind_pick.py` and
built by `tools/blind_pools.py` (branch `mac-scripts`, run on the Mac next to the pipeline): popularity 90+,
300+ plays, rating deviation 90 or less, at least two moves of yours, no `equality` puzzles, none of the
app's other puzzles, about 70 / 20 / 10 middlegame / endgame / opening.

- **`bt` Blind tactics** (`blind-tactics-app.json`, ~53,000, full v2 rows with game info, ~5.6 MB gzip; a starter
  part of 75 per 100 points, ~0.2 MB, then 7 parts of ~0.8 MB):
  400s all ~500, 500s 1,000, 600-799 1,500 per 100, 800-2599 2,500 per 100, 2600s 2,000, 2700+ all there is.
- **`br` Blind storm + streak** (`blind-runs-app.json`, 48,000, lean rows: `id fen hidden solution color
  rating themes`, ~2.3 MB gzip; a starter part of 100 per 100 points, ~0.09 MB, then 4 parts of ~0.55 MB): Lichess's storm/streak rating steps only (6,000 each in 1000-1100 and
  1100-1200, fewer higher up), with a longest puzzle per step: 2 moves below 1100, 3 below 1270, 4 below
  2100, then 5, in the natural mix of lengths within that.

`node build.mjs puzzles-app.json blind-tactics-app.json blind-runs-app.json` (or `node tools/split_puzzles.mjs
<file>`; the file's `kind` says which pool) cuts each into parts as above, every part an equal share of each
100-point band and phase (`br`: and length). Each blind pool has its own starter as part 1 (`starter: true` in
the manifest) and no rare-theme part: a blind page loads its own starter first (`store.open`), never the
visualisation starter set, and the parts after it as you run low. The part files say their pool (`pool: 'bt'`), and
the app keeps three lists (`PUZZLES`, `BLIND`, `RUNS`). Rows are read by field name (`decodePuzzles`).

**Rated / Casual** (December 2026): each puzzle mode (Visualisation tactics, Blind tactics, Opening) has a
switch at the top of its settings (`FK[mode].casual`: `tCasual`, `bCasual`, `oCasual`; default rated). A
casual result is saved with `c: 1`: it never changes a rating (`deriveRatings` skips it), but the puzzle
counts as played, so it isn't rated later either. The strip shows "· casual" and, after the puzzle,
"casual" instead of the change. Older builds would rate such results until they update (no MODEL change:
ratings are always recalculated from the results).

## Build

    npm install
    node build.mjs                            # writes dist/ from the puzzle parts in puzzles/
    node build.mjs path/to/puzzles-app.json   # first adds new puzzles as new parts (see below), then builds
    node build.mjs puzzles-app.json blind-tactics-app.json blind-runs-app.json   # the blind pools too

### Puzzle parts (December 2026)

Visitors no longer download one big puzzle file. `tools/split_puzzles.mjs` (run by `build.mjs` when a puzzle
file is given, or on its own: `node tools/split_puzzles.mjs <puzzles-app.json> [--fresh]`) cuts it into
self-contained v2 files in `puzzles/` (committed), listed in `puzzles/manifest.json`:

- **starter** (~0.8 MB gzip): 75 puzzles per 100-point band of each tactics pool, all 2-10 ply opening
  puzzles, 150 per ply length of the 11-20 ply ones. Loaded on the first visit to a puzzle page.
- **pools**: `vs` visualisation tactics with 1-10 hidden plies (6 parts), `vl` 11+ (6 parts), `ol` 11-20 ply
  openings (3 parts); the blind pools `bt` and `br` (each its own starter part, then 7 / 4 parts), see Blind pools above. Each part holds an equal share of every rating band. Themes with fewer than 1,000
  puzzles ("rare", listed in the manifest) are all in part 1 of their pool, so theme filters work early; the
  app weights picks by total/loaded per pool and stratum (`store.weight`) so they still come up at their real
  share, and shows counts as "about …" until a pool is complete.
- **refill** (`refill` in main.js): when fewer than 30 fresh puzzles are left within 200 points of your rating
  with the current settings, the next part of the pool you play comes in (only if it would add at least 5).
  An empty filter fetches parts until something fits. Storm/streak refill when a rating step runs short.
- **installed app** (`keepAhead`): loads part 1 of every pool at once (blind pools: their starter and part 2)
  and always keeps one part ahead.
- **adding puzzles**: run the split again with the new full file: old files are never rewritten (names and
  caches stay), new puzzles become new parts at the end of their pool; new 2-10 ply openings get
  `eager: true`, so every visitor fetches them. **Deleting**: puzzles missing from the new file go into the
  manifest's `removed` list and the app skips them. `--fresh` re-splits everything (everyone downloads again).
- `build.mjs` copies the listed files to `dist/puzzles/` and writes a small index (`puzzles/index-<hash>.json`).
  The service worker precaches only that index; the page caches each part in `bt-data` when it fetches it.
  `dist/_headers` (statichost) marks everything in `/puzzles/*` immutable for a year (names change with content).
- Tests: `test-parts.mjs` (own server, counts downloads), `test-downloads.mjs`. Automated browsers load all
  parts at once unless `localStorage['bt.test.parts']` is set, so the older tests see every puzzle.

Tests: `node test-merge.mjs` (progress model, plain Node). Browser tests (headless Chrome, test-only):
`node test.mjs`, `test2.mjs`, `test10.mjs`, `test12.mjs` (privacy), `test-backup.mjs` (backup files),
`test-lean.mjs` (parked features), `test-clean.mjs` (home/about, last page, per-section settings, info, arrows), `test-round2.mjs` (filters per mode, sticky strips, general input settings, illegal-move count, trimmed Stats), `test-round4.mjs` (phone knight tab, side-to-move inputs, update dot and box with a real service-worker update), `test-hidden.mjs` (arrows on boards of hidden tabs, see `src/board.js`), `test-peek.mjs` (rated/casual Maia games and peeking), `test-mouse.mjs` (drag and click moves without feedback, see `src/blindinput.js`), `test-book.mjs` (Opening settings → Skip unusual openings: Off / 0.5 / 1 / 2 %), `test-egnotes.mjs` (endgames from the downloaded puzzle batches and their notes, own server), `test-bins.mjs` (opening warm-up / pairs / ranges, tactics range, "bin played through" rounds, Stats sections, Maia time controls and clocks while `maiaClock` is on); plain Node: `test-rounds.mjs` (rounds, warm-up tracks, ratings per time control, Maia's thinking time)
with `cd dist && python3 -m http.server 8765` running. The tests of the parked game import (`test3.mjs`, `test4.mjs`)
need a Lichess account with games: `LICHESS_USER=<username> node test3.mjs` (no username is stored in the code).

## Data files

- `public/games.json` (parked, see above): miniatures (≤ 25 moves, decisive, at least one world champion or other very famous player;
  moves only, no notes), made with `python3 tools/make_games.py <games.pgn | games.json> …`. The famous-player
  list is at the top of that script. Games already in the file keep their id, so saved progress stays attached.
  (`tools/commentary.json` and `tools/merge_commentary.py` are no longer used.)

- Memorisation evaluations (December 2026): Stockfish's evaluation and 3 best lines for every position of the
  games in `public/games.json`, searched to depth 24 on a computer, so stepping through a game with the Stockfish
  switch on shows them at once (`memo/evals.json`; `build.mjs` writes the games' rows to
  `dist/games-evals-<hash>.json`, fetched the first time a game is shown with Stockfish on and kept offline). After
  adding or changing games: `node tools/memo_evals.mjs positions positions.json` (the positions without an
  evaluation), `python3 tools/make_memo_evals.py positions.json out.json` (resumable; on a Mac:
  `tools/memo-evals/run.sh` of the side branch `mac-scripts`, with its own copy of positions.json),
  `node tools/memo_evals.mjs add out.json`, then `node build.mjs`. `node tools/memo_evals.mjs check` counts what is
  missing. Positions without one (and games you add yourself) use the live engine, which then also searches the
  game's next moves while you look at a position.

- Endgame trainer (December 2026): no positions of its own. It starts from the final position of an endgame
  puzzle in the puzzle batches the device has downloaded, from any mode, played or not (the solution is behind
  you, nothing is spoilt); opened first, it fetches Blind storm's part 1 (87 KB), and running low on positions you
  haven't played, another batch. The defender's best reply and Stockfish's evaluation (for Easy / Medium / Hard,
  and to leave out puzzles that don't end clearly winning) come from a small note per batch
  (`dist/puzzles/eg-<part>-<hash>.json`, written by `build.mjs` from `endgames/analysis.json`; see
  `tools/endgame_notes.mjs`). To analyse the endgame puzzles of new batches: `python3 tools/endgame_candidates.py
  candidates.json.gz` (the ones not analysed yet), `python3 tools/make_endgames.py candidates.json.gz out.json`
  (Stockfish, 400k nodes a position, resumable; on a Mac: `tools/endgames/run.sh` of the side branch
  `mac-scripts`), `node tools/endgame_notes.mjs add out.json`, then `node build.mjs`. (Until December 2026 the
  trainer had its own list, `public/endgames.json`, from `python3 tools/make_endgames.py lichess_db_puzzle.csv.zst
  out.json`; its analysis is part of `endgames/analysis.json`.)

## Maia-3 (human-like opponent)

- `public/maia3-5m-q8.onnx`: the 5M Maia-3 model from the `maia3-js` npm package with its weight matrices stored
  as int8 (`python3 tools/quantize_maia.py node_modules/maia3-js/models/maia3_5m.onnx public/maia3-5m-q8.onnx`;
  7.2 MB instead of 22.5 MB, top move agrees 99.6% with the original).
- `build.mjs` bundles `src/maia-worker.js` with the WebAssembly-only ONNX Runtime and copies its .wasm (14.8 MB)
  under a versioned name. Both are downloaded only when someone first plays Maia, then cached offline.
- Both come from [jsDelivr](https://www.jsdelivr.com), the free CDN for open-source projects, and so does Stockfish's
  .wasm (1.8 MB), so they don't count against the host's traffic (`src/cdn.js`): the runtime from the official
  `onnxruntime-web` npm package, the model and Stockfish from the side branch `maia-cdn` of this repository at a fixed
  commit (jsDelivr serves a GitHub repository only up to 50 MB per version and refuses the 205 MB `stockfish` npm
  package; that branch holds only these files and never goes live). `src/cdnfetch.js` checks each file's sha256
  (from the copy in `dist/`, at build time) and the app takes the copy in `dist/` when the CDN fails, stalls for 15 s
  or sends anything else; `sw.js` keeps only right copies, and gives someone who already has the copy from this host
  that one. Stockfish starts in `stockfish-boot.js` (`src/stockfish-boot.js`), which gets the .wasm, then loads
  stockfish.js and answers its request for the .wasm with those bytes. `CDN_ON = false` in `src/cdn.js` serves
  everything from this host only. Test: `test-cdn.mjs` (plays jsDelivr on :8772).
- Maia-3's code and weights are AGPL-3.0 (CSSLab); keep this repository public so the source stays available.

## Publish (GitHub + statichost.eu)

The code lives in a public GitHub repository (it must stay public: Maia is AGPL-3.0). The site is served by
[statichost.eu](https://www.statichost.eu) (Sweden, no visitor data collected), which publishes the ready-built
`dist/` folder straight from the repository: `statichost.yml` says `public: dist`, so there is no build step there.

1. Build locally (`node build.mjs`) and commit the source together with `dist/`.
2. Push to GitHub.
3. On statichost.eu: create a site from the repository's address. The site is at
   `https://<site-name>.statichost.page/` until a domain of your own is pointed at it (an ALIAS/CNAME record to
   `<site-name>.statichost.page`, see their docs).
4. For automatic updates, add a GitHub webhook (repository Settings → Webhooks): payload URL
   `https://builder.statichost.eu/<site-name>`, content type `application/json`, push event only. Every push
   then rebuilds the site; without it, press the build button in the statichost dashboard.

Progress belongs to the exact web address. When the address changes (e.g. moving to your own domain), people
carry their progress over with a backup file (below).

## Versions, tests, the beta and rolling back (December 2026)

**Version and what's new.** `CHANGELOG.md` holds one short line per change, in plain words, newest first.
Each version is the date it went live (`## 2026.12.17`; a second release that day is `2026.12.17.2`); the top
one is the app's version. `build.mjs` reads it (`tools/changelog.mjs`) and the app shows it in Settings →
Version, with "What's new" (the latest 12 versions). Changes that aren't live yet go under `## Next` at the
top: the beta shows them as "In the beta", the normal version never does. `node tools/changelog.mjs check`
checks the format (the tests do too).

**Tests before every push.** `npm test` (`run-tests.mjs`) runs the whole suite against the built `dist/`
(about 12-15 minutes; a failed file runs once more and counts as flaky if it then passes; output in
`test-logs/`). GitHub runs the same check, named `tests`, on every push (`.github/actions/suite`, used by
`tests.yml` on every branch and by `beta.yml` on beta; free for public repositories) and shows ✓ or ✗ next to
the commit. The repository rule "main needs tests" (Settings → Rules → Rulesets: default branch, "Require
status checks to pass" with the check `tests`, plus "Block force pushes") makes main refuse a commit that
hasn't passed.

**Beta first, live in batches (since 19 December 2026, Amos's wish).** The `beta` branch is published on
GitHub Pages at <https://am-os-k.github.io/visuallychess/> after its tests pass (`.github/workflows/beta.yml`,
the committed `dist/` as it is). Live (main, statichost) only ever moves to a commit the beta already has, so
the beta is never behind live, and `beta` is always main plus the features waiting for a release (a straight
line on top of main).
1. **A feature that passed its preview** (Amos said OK) goes to the beta, not to live: rebase the feature
   branch on `beta`, add its plain-words line under `## Next` in `CHANGELOG.md` (keep the other lines there),
   `node build.mjs` (rebuild, never merge `dist/` by hand), commit, push the branch, wait for ✓ `tests`, then
   fast-forward beta: `git push origin <sha>:beta`. Don't run `changelog.mjs release` for this.
2. **A release** (Amos taps Release on the card that lists `node tools/changelog.mjs next`): on `beta`,
   `node tools/changelog.mjs release` (`## Next` becomes today's version), `node build.mjs`, commit
   "Version …", push beta, wait for ✓ `tests` on that commit (beta.yml), then `git push origin <sha>:main`
   (a fast-forward). statichost publishes it, and `release.yml` tags it (`v2026.12.19`) with a GitHub
   release of its lines. Then republish the claude.ai live preview from main.
3. **An urgent fix** for live, only when Amos asks for it: a branch from main with its own version
   (`## Next` + `release`), ✓ `tests`, fast-forward main, then rebase `beta` onto the new main (push it
   with `--force-with-lease`) so the beta has the fix too.
4. **A feature dropped from the beta** before a release: `git revert` it on beta (and remove its `## Next`
   line), so the next release doesn't carry it.

Changes that visitors don't see (tests, tools, workflows, the README) take the same road, without a
`## Next` line: on to the beta, then live with the next release.

Settings → Advanced (closed until tapped) has "Try the beta version", which warns first and then opens the
beta's address; the beta has an orange stripe, a "beta" mark, "In the beta" in What's new and "Back to the
normal version" (`src/release.js`: which copy it is follows from the address, so the same build serves both).
Progress belongs to the address, so it comes along through Lichess sync or a backup file. One-time setup
(done 2026-12-17): Settings → Pages → Source "GitHub Actions"; Settings → Environments → github-pages →
Deployment branches: `beta`; the sync function's `ALLOWED_ORIGINS` (Scaleway) has `https://am-os-k.github.io`.
The beta must not raise `MODEL` (progress-model.js) on its own: the live devices it syncs with would have to
download everything again.

**Rolling back.** If a version that went live is broken:
1. right away, without any code: statichost dashboard → the site → its builds → "Publish this build" next
   to the last good one. Visitors get it on their next visit (the offline copy updates itself).
2. then undo it on main (`git revert <commits>`, push through the tests like any change), so the next push
   doesn't bring the broken version back. The tags `v<version>` (and `stable-backup-1`) mark the versions
   that were live.
A rollback brings back the code, not stored progress: it only matters when a version changed how
progress is stored (`MODEL`), which the tests guard.

**The address (December 2026): visuallychess.org.** The registrar's DNS points every name at the statichost site
(root: ALIAS `visuallychess.statichost.page.`, `www`: CNAME to the same), and each name is added under the site's
Settings → Domains (HTTPS comes by itself): visuallychess.org is "Primary", www.visuallychess.org gets statichost's
"Redirect 301". Leave "Redirect to primary" next to `visuallychess.statichost.page` off: a redirect by the server
would come before the page could offer to take results along. The page sorts the names out itself (`src/address.js`):
- `src/redirect.js`, the first script in `<head>`, sends other names (www, .com, typos; listed one by one, since
  previews run on other `.com` hosts) to the same page on visuallychess.org before anything shows, in case a
  name reaches the site without statichost's redirect;
- the old address `visuallychess.statichost.page` goes there too when nothing is stored on it; with results or
  saved opening lines it shows "visuallychess has moved" (main.js `movedNotice`): save a backup file, or log in
  with Lichess on the new address (results come back through sync), then Go. "Stay here for now" lasts per tab.
- `lichess-login.html` never moves: a login finishes on the address it started on.
- The sync function's `ALLOWED_ORIGINS` lists the old and the new address (and the beta's). Lichess needs nothing:
  the login sends Lichess back to whatever address the app runs on. The beta's "Back to the normal version" opens
  visuallychess.org (`LIVE_URL` in `src/release.js`).
- Tested by `test-domain.mjs` (answers the browser's requests for these hosts from `dist/`, no server needed).

## Looking back after a puzzle or game

`src/analysis.js` turns a board into an analysis board when a puzzle, endgame/drill, Maia game or miniature
Memory run is over (and in miniature Browse): step through the moves, move pieces to try a side line, and
switch on Stockfish (setting `engineOn`, off by default and remembered) to see its best move as an arrow with
the evaluation (Settings → Stockfish: 1–3 lines, `engineLines`). The box sits right under the board, with the
move buttons and the switch in one row. All boards share one Stockfish worker; only the newest position is
searched (1.2 s each, results cached).

In the stacked layout (narrower than 900 px), the endgame trainer's and Maia's move box, result and buttons are
moved right under the section's top line, above the move list (`placePlayControls` in main.js).

## Preview on claude.ai

`node make_preview.mjs` (after a build) writes `../preview/`: the built app without the CSP meta tag (the
preview host sets its own) and with the Maia model renamed to `maia3-5m-q8.onnx.wasm`, because that host only
serves some file types. Those files are published to the private claude.ai artifact used for testing.
Service workers, downloads and the Lichess/Chess.com/tablebase requests don't work there.

## Backups and moving between devices

Settings → Backup & other devices saves `visuallychess-backup-YYYY-MM-DD.json` (a download on computers; the
share sheet on phones, so AirDrop or Save to Files) and opens one again. Opening shows what the backup would add,
then **Merge** (default) or **Replace**. The Stats tab reminds you about once a month when there are new results ("Not now" waits
another month). Backups from before the rename (`blind-tactics-backup-…`) still open.

How merging works (`src/progress-model.js`, tested by `node test-merge.mjs`):

- Progress is a set of logs: puzzle attempts, endgame results, Maia games. Every result has a unique id `u`
  (results saved before format 2 get a stable id made from their content, so two copies of the same old result
  count once). Miniatures keep per-game bests plus a run count per device.
- Merging keeps the union; removed results (`del`) and resets (`clearedAt`) are remembered so they stay removed.
- Ratings are never merged: they are recalculated by replaying the results in time order (Glicko-2 has no time
  decay here, so a replay gives exactly the ratings you saw). Only the first attempt at a puzzle is rated, also
  when the same puzzle was played on two devices.
- The merge is order-independent and repeatable, so backups can go back and forth as often as you like.
  Two open tabs of the app use the same merge, so they no longer overwrite each other's results.

## Sync between devices

For people logged in with Lichess (`lichessLogin`). The app stays local-first: each device keeps its full
progress. Since protocol 2 (December 2026) the server doesn't merge or even read progress: it keeps what the
devices send as sealed packages, and the devices merge them with the same `mergeProgress` as backup files.
So new kinds of results (drills, miniatures, anything later) and deleting single results never need a new
upload of the function. Settings stay on each device; saved opening lines travel along (kept from both sides).

- **Server:** `sync/handler.js`, a Scaleway Serverless Function (Node, Paris) storing
  `users/<lichess id>.json` in a private Object Storage bucket (`sync/s3.js`: get/put/delete/list with AWS
  Signature V4, no dependencies). It asks Lichess whose the login key is (`/api/account`, cached 10 min),
  handles one request per person at a time, and limits requests per person and body size (5 MB). No tokens or
  progress in its log. Build the upload with `node sync/build.mjs` → `sync/dist/visuallychess-sync.zip`
  (handler `handler.handle`). Settings on the function: `S3_BUCKET`, `S3_REGION` (`fr-par`),
  `ALLOWED_ORIGINS` (the app's addresses, comma-separated), secrets `S3_ACCESS_KEY`, `S3_SECRET_KEY`;
  optional `MAX_BODY`, `COMPACT_PKGS`, `COMPACT_BYTES`. GET answers `{ ok, protocol, … }` (check `protocol`
  after an upload). Upload a new function before pushing an app that needs it: the function answers old
  and new apps, but an old function refuses `sync2`.
- **Protocol 2:** one POST with a JSON body sent as `text/plain` (a "simple" request: no CORS preflight,
  and it can travel with `keepalive` while the page is being frozen): `{ token, op: 'sync2', epoch, have, fv,
  full, pkg?, base? }` → `{ epoch, seq, base, pkgs, compact }`. Stored per person: `{ v: 2, epoch, seq,
  base: { upTo, fv, pkg }, pkgs: [{ n, at, fv, pkg }] }`, where a `pkg` is `{ data, lines }` exactly as a
  device sent it. `epoch` names the stored copy (new after a delete); `have` is the last package number the
  device has merged; `fv` is `MODEL` (`progress-model.js`: how progress is stored). A device that knows the epoch sends only what is
  new (`progressSince`, 10 min margin) and gets the base (if it hasn't got it) and the other devices'
  packages after `have`; otherwise the server answers 409 and the device sends everything (`full`). When
  there are more than `COMPACT_PKGS` (30) packages or they pass `COMPACT_BYTES` (400 kB), the server asks
  (`compact`) for a combined copy: the device sends its whole progress as `base: { upTo: have, pkg }`, which
  replaces the packages up to there. Safety rule: a combined copy is taken only from a device whose `MODEL`
  is at least as new as every package it replaces, so an older build can never drop a kind of data it
  doesn't know. After an update that raises `MODEL` a device fetches everything once (`have` 0); the first
  protocol-2 sync of a device sends everything once. A function from before protocol 2 answers 400
  `{ error: 'op' }` to `sync2`: the app then uses `op: 'sync'` and tries protocol 2 again after 15 minutes,
  so the app can go live before the new function is uploaded (`test-sync-upgrade.mjs`, against the old
  function kept in `sync/handler-v1.mjs`). `op: 'delete'` removes the copy. Ratings
  are not stored (`withoutRatings`): every device recalculates them from the results. Apps from before
  protocol 2 (`op: 'sync'`) still work: their results are stored as a package, and they get the merged copy
  back (merged in the function with its bundled `progress-model.js`). A stored copy from before protocol 2
  becomes the base, with the same epoch.
- **Rules for later changes (so the function never needs touching):** new kinds of results are logs
  (entries with an id `u` and a time `t`); `normaliseProgress` keeps logs it doesn't know and
  `mergeProgress` unions them, so even older builds carry them along. Deleting a single result = adding
  its `u` to `del`; a reset = `clearedAt`. Never drop a kind of data from `normaliseProgress`. Raise `MODEL`
  for a new kind that is not a log or a new shape of an existing kind (`test-merge.mjs` fails when the
  known kinds change without it).
- **App:** `src/sync.js` (state in `bt.v1.sync`, never the login key). Syncs when the app opens or comes to
  the front (if the last sync is older than 30 s), when it goes to the background (only if something is new),
  3 minutes after new results, and with Sync now. Settings → Lichess account: sync switch, status, Sync now,
  Delete my synced data (also switches sync off on that device), Log out (forgets the sync state).
- **Address:** `src/sync-config.js` (`SYNC_URL`); `build.mjs` puts it into the app and into the CSP.
  Tests: `test-sync-server.mjs` (the function in Node against `sync/fakes.mjs`: signing checked against AWS's
  published examples, storage that checks every signature, a fake Lichess) and `test-sync.mjs` (two browser
  devices) and `test-sync-upgrade.mjs` (moving from the old function to the new one); both need
  `VC_SYNC_URL=https://sync.test.invalid/ node build.mjs …`, then rebuild normally.

## Feedback (December 2026)

Home → **Send feedback** (also linked from About) opens `#pane-feedback` (`src/feedback.js`): a message (at
most 2,000 characters) and an optional email address, for an answer. It goes to the sync function as
`{ op: 'feedback', message, email, build, website, ms }` (no Lichess login), which saves it as
`feedback/<day>/<time>-<random>.json` in the same bucket (`sync/feedback.js`). Only what people type and the
app's version number are kept. Against spam: `website` is an off-screen field people never fill in, `ms` is how
long the page was open (the app waits until 3 seconds have passed; quicker counts as a bot): either way the
function answers "ok" and keeps nothing. Then 5 messages an hour per sender (by IP address, only a hash, in
memory) and `FEEDBACK_PER_DAY` (50) a day in all, so a flood can't fill the bucket. Failed sends keep the
message in the form.

**Daily check (email only when action is needed):** a CRON trigger on the function (Scaleway: the function →
Triggers; schedules are in UTC, `0 7 * * *` = 08:00 in the Netherlands in winter, 09:00 in summer) posts
`{"op":"digest","key":"<DIGEST_KEY>"}`. The function sends ONE email through Scaleway Transactional Email, and
only when something needs the owner (`sync/feedback.js` digest, `sync/alerts.js`):
- **feedback** that came in since the last check (with one message from someone who left an address, Reply
  answers them; otherwise each address is a reply link);
- **errors in the function:** every request that fails with a server error adds one to
  `alerts/errors/<YYYY-MM-DD>.json` = `{ n, kinds: { "<op>: <short error>": n } }` (never what was sent; kept 90
  days); the email has the new ones since the last check;
- **the site down:** `SITE_URL` (default `https://visuallychess.org/`, `off` skips it) doesn't answer with the
  app within 15 seconds;
- **puzzles running low:** devices that have every part of a mode's puzzles and fewer than 30 unplayed ones
  within 200 points of their rating say so in their usage count (`low`, below); the email names the mode and
  rating band, the same mode and band at most once a week.

Nothing to report: no email. `feedback/state.json` remembers what was reported (`last` message, `err` = the
day and counts already reported, `lowDay`, `lowSent`); if sending fails, everything comes again the next day.
The same run deletes messages older than 12 months. `{"op":"digest","key":"…","test":true}` sends a test email
and changes nothing. Feedback and problems are also on the stats page (below). Settings on the function:
secrets `DIGEST_KEY` (long random text, also in the trigger's arguments) and `TEM_SECRET_KEY` (an API key of
an IAM application with `TransactionalEmailEmailApiCreate`), `TEM_PROJECT_ID`, `MAIL_FROM` (on a domain
verified in Transactional Email, so this needs visuallychess.org), `MAIL_TO`; optional `TEM_REGION` (`fr-par`),
`MAIL_TZ` (`Europe/Amsterdam`), `FEEDBACK_PER_DAY`, `SITE_URL`. GET shows `feedback: true`, `alerts: true` and
`digest: 'ready'` or the missing settings. Before the digest is set up, messages can be read in the bucket (Object Storage →
the bucket → `feedback/`). Tests: `test-feedback-server.mjs` (the function against fakes, a fake
Transactional Email included) and `test-feedback.mjs` (the page in a browser; the function is answered by
request interception). Upload the new function before pushing an app with the Feedback page: an older
function answers 401.

## Usage counts (December 2026)

So we know roughly how many people use the app and what they play, without tracking anyone. No ID, no cookie,
no third party: the counts go to the sync function, which keeps only daily totals.

- **App:** `src/counter.js`. Once a day, the first time the app opens (local date), it sends `{ op: 'count',
  visit: { new, week, month, dev, app, sync, beta, from? } }`: new = the device's first day ever (no stored
  progress before), week / month = its first day this ISO week / month (so a week's or month's sum counts each
  device once without an ID), dev = phone / tablet / computer (coarse pointer and screen size), app = installed
  or browser, sync and beta, and only for a new device the referring website's domain. Every finished puzzle or
  game calls `played(mode, rating, ok)` (main.js `rate`, runs.js, endgame.js, play.js with Maia's rating,
  memo.js, drills.js); what was played goes with `sendBeacon` when the page is hidden or left (and with the next
  visit): `play: { <mode>: { n, ok, first, b: { <band>: [n, ok] } } }`, bands of 100 rating points, first = the
  device's first report of that mode today. A mode running out of puzzles goes with the next report as
  `low: { <mode>: <band> }`, at most once a day per mode: Visualisation tactics, Opening and Blind tactics when
  every part of the mode's pools is downloaded and fewer than 30 (`REFILL`) unplayed puzzles are within 200
  (`NEAR`) of the target rating, with settings that don't narrow the puzzles (no themes or opening filter, either
  side, at least the usual player range, no custom rating range; main.js `checkLow`); Blind storm and streak
  when every part is downloaded and a step of the curve has fewer unplayed puzzles than it takes (runs.js
  `short`). On the device only `bt.v1.count` (dates of the last report and what is waiting). Not counted: the claude.ai preview (a frame), automated browsers and localhost (unless
  localStorage `bt.test.count`), bots, and Settings → Advanced → "Don't count this device" (`bt.v1.nocount`,
  per device; meant for the owner's own devices).
- **Function:** `sync/stats.js`, ops `count` (no login; adds to `stats/<YYYY-MM>.json`, UTC days, `low` as
  `lows: { <mode>: { <band>: devices } }`; per sender at
  most `COUNTS_PER_HOUR` (60) reports an hour, by a hash of the IP address kept in memory only; bots by
  user agent are answered but not counted; one read-and-write per month file at a time, exact while the function
  runs as one instance) and `stats` (secret `STATS_KEY`; after 10 wrong keys an hour a sender is refused; it
  answers the month files, the feedback of the last 90 days and the error counts of the last 30). GET
  shows `counts: true` and `stats: 'ready'` or the missing setting.
- **Stats page:** `statistics.html` + `src/stats-page.js` → `dist/statistics.html`, `dist/stats.js`; not linked anywhere,
  not in the offline copy, `noindex`. It asks for `STATS_KEY` once (kept in that browser, "Forget the key"),
  then shows devices per day (new / returning), different devices per week or month, puzzles and games per mode,
  the ratings of the puzzles played per mode, devices (phone, installed app, sync, beta) and where new devices
  came from, for 30 days, 90 days or everything, with a table under every chart and a CSV download. At the top:
  **Feedback** (newest first, with a reply link where people left an address) and **Problems** (function
  errors per day, modes running low per rating band). Open it at `<the site>/statistics` (statistics.html; it was stats.html before the links).
- **Tests:** `test-stats-server.mjs` (the function against the fake bucket) and `test-counter.mjs` (the app and
  the stats page in a browser; the function is answered by request interception).
- Settings → Privacy and About say what is counted (Dutch rules: analytics with little privacy impact need no
  consent, but people must be told).

## What leaves the device

Nothing but the anonymous usage count (see "Usage counts"), since the Lichess tablebase defence was dropped
(December 2026), unless you send feedback (the message, an optional email address and the app's version number,
to the sync function) or use **Log in with Lichess**
(lichess.org: the login, the daily check and Log out; no permissions asked) and sync (the sync function on
Scaleway in Paris: your results and saved opening lines, with your Lichess username). Only while `gameImport` is switched on:
Lichess / Chess.com game imports (username); Settings → Privacy → Offline mode (shown with that feature) blocks
them. The Content-Security-Policy in index.html enforces that list in the browser. Backup files are made on the device and go only where the user sends them.
