// Links to one page or drill (December 2026), to share or bookmark: visuallychess.org/install,
// /knight-moves, /blind-storm … open the app on that page. build.mjs writes a copy of index.html for
// every name in LINK_FILES (install.html, knight-moves.html …) next to index.html: statichost and GitHub
// Pages (the beta, am-os-k.github.io/visuallychess/install) both serve /install from install.html, and
// as the copies sit in the same folder, the app's files load as they do from index.html. The offline
// copy (sw.js) answers these addresses with index.html. The forwarding of the other addresses keeps the
// path (address.js). main.js keeps the address bar on the page you're on (history.replaceState, so the
// back button still leaves the site as before): copying the address shares that page. Home has no name
// of its own; an address without one opens the page used last, as before.
// /stats is the app's Stats page; the private usage page is /statistics (statistics.html).
// An address with a #name (the first version of these links, and the only kind the claude.ai preview
// passes on) opens that page too; the address bar never shows one.

/** page (main.js showTab name) → its name in links. The drills under More have their own (DRILL_LINKS). */
export const PAGE_LINKS = {
  about: 'about', install: 'install', feedback: 'feedback',
  train: 'visualisation-tactics', opening: 'opening-visualisation',
  blind: 'blind-tactics', storm: 'blind-storm', streak: 'blind-streak',
  endgames: 'endgames', games: 'games', memo: 'memorisation',
  stats: 'stats', settings: 'settings',
};
/** drill (drills.js DEFS) → its name in links */
export const DRILL_LINKS = { coord: 'coordinates', colour: 'square-colours', diag: 'diagonals', bishop: 'bishop-moves', knight: 'knight-moves' };
/** American spellings that get a file of their own too (the address bar then shows the page's own name) */
const US_FILES = ['visualization-tactics', 'opening-visualization', 'memorization', 'square-colors'];
/** Every name that gets a copy of index.html (build.mjs) and that sw.js answers with index.html. */
export const LINK_FILES = [...Object.values(PAGE_LINKS), ...Object.values(DRILL_LINKS), ...US_FILES];

// Other ways people may write them (in a #, or typed by hand): the names the code uses, American
// spelling, a few short forms.
const ALSO = {
  home: { tab: 'home' }, drills: { tab: 'drills' }, more: { tab: 'drills' },
  tactics: { tab: 'train' }, 'vis-tactics': { tab: 'train' }, visualisation: { tab: 'train' },
  opening: { tab: 'opening' }, openings: { tab: 'opening' },
  storm: { tab: 'storm' }, streak: { tab: 'streak' },
  endgame: { tab: 'endgames' }, maia: { tab: 'games' }, 'games-vs-maia': { tab: 'games' }, 'play-maia': { tab: 'games' },
  'use-as-an-app': { tab: 'install' }, app: { tab: 'install' },
  colours: { drill: 'colour' }, 'square-colour': { drill: 'colour' }, bishop: { drill: 'bishop' }, knight: { drill: 'knight' },
  diagonal: { drill: 'diag' }, coordinate: { drill: 'coord' },
};
const BY_NAME = new Map();
for (const [tab, n] of Object.entries(PAGE_LINKS)) BY_NAME.set(n, { tab });
for (const [drill, n] of Object.entries(DRILL_LINKS)) BY_NAME.set(n, { tab: 'drills', drill });
for (const [tab] of Object.entries(PAGE_LINKS)) if (!BY_NAME.has(tab)) BY_NAME.set(tab, { tab });   // train, blind, memo …
for (const [drill] of Object.entries(DRILL_LINKS)) if (!BY_NAME.has(drill)) BY_NAME.set(drill, { tab: 'drills', drill });   // coord, diag …
for (const [n, t] of Object.entries(ALSO)) if (!BY_NAME.has(n)) BY_NAME.set(n, t.drill ? { tab: 'drills', drill: t.drill } : t);

/** The page (and drill) a link name names: { tab, drill? }, or null when it names none. */
export function linkTarget(name) {
  let s = String(name || '');
  try { s = decodeURIComponent(s); } catch { /* a stray % */ }
  s = s.replace(/^#/, '').replace(/^\/+|\/+$/g, '').replace(/\.html$/i, '').trim().toLowerCase()
    .replace(/[\s_+]+/g, '-')
    .replace(/visuali[sz]ation/g, 'visualisation').replace(/memori[sz]ation/g, 'memorisation').replace(/colou?r/g, 'colour');
  if (!s) return null;
  return BY_NAME.get(s) || null;
}

/** The last part of a path: '/visuallychess/install' → 'install', '/' → ''. */
const lastPart = (path) => String(path || '').slice(String(path || '').lastIndexOf('/') + 1);

/** The page an address names: by its path (visuallychess.org/install), else by its #, else null. */
export function addressTarget(loc = location) {
  return linkTarget(lastPart(loc.pathname)) || linkTarget(loc.hash);
}

/** The link name of a page ('' for Home, which has none). drill: the drill on show, for the drills page. */
export function linkFor(tab, drill) {
  if (tab === 'drills') return DRILL_LINKS[drill] || '';
  return PAGE_LINKS[tab] || '';
}

// The claude.ai preview runs the app in a frame whose address must stay as it is (a reload would ask
// its host for a file it doesn't have): there the address is left alone.
const inFrame = () => { try { return window.top !== window.self; } catch { return true; } };

/** Put the page's link in the address bar (the app's folder + its name; no # ever) without a new
 *  history entry. */
export function showLink(name, loc = location, hist = history, framed = inFrame()) {
  if (framed) return;
  const path = loc.pathname || '/', dir = path.slice(0, path.lastIndexOf('/') + 1);
  const to = `${dir}${name}${loc.search || ''}`;
  if (to === `${path}${loc.search || ''}` && !loc.hash) return;
  try { hist.replaceState(hist.state, '', to); } catch { /* a browser that won't */ }
}
