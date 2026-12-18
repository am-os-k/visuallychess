// The app's web address. Since December 2026 it lives at visuallychess.org; the other names below only
// lead there. Progress, the Lichess login and an installed app belong to one exact address (the
// browser keeps them per origin), so they don't move by themselves:
//  - other names (www, .com, typos) never held anything: they jump to visuallychess.org at once
//    (redirect.js, before the page shows);
//  - the old address jumps too when nothing is stored there; otherwise it shows "visuallychess has
//    moved" (main.js showMoved) with a backup button, so nobody leaves their results behind.
// statichost.eu serves all of them from the same files, and its _redirects rules can't tell host
// names apart, so this has to happen in the page. Hosts not listed (localhost, previews) are left alone.
export const HOME = 'visuallychess.org';
export const OLD = ['visuallychess.statichost.page'];
// Listed one by one rather than by ending: previews of the app run on other .com hosts.
export const ALIASES = ['www.visuallychess.org', 'visuallychess.com', 'www.visuallychess.com',
  'visualychess.org', 'www.visualychess.org', 'visualychess.com', 'www.visualychess.com'];

/** 'home', 'old' (the app's address before the move), 'alias' (a name that only leads home) or 'other'. */
export function addressKind(host) {
  const h = String(host || '').toLowerCase().replace(/\.$/, '');
  if (h === HOME) return 'home';
  if (OLD.includes(h)) return 'old';
  if (ALIASES.includes(h)) return 'alias';
  return 'other';
}

/** The same page on visuallychess.org. */
export const homeUrl = (loc = location) => `https://${HOME}${loc.pathname || '/'}${loc.search || ''}${loc.hash || ''}`;

/** Something stored here that could be left behind: results or saved opening lines (a quick look,
 *  before the app has loaded; main.js decides with the full count). */
export function storedHere() {
  try {
    if (localStorage.getItem('bt.v1.progress')) return true;
    const s = JSON.parse(localStorage.getItem('bt.v1.settings') || 'null');
    return !!(s && Array.isArray(s.savedLines) && s.savedLines.length);
  } catch { return false; }   // storage off: nothing can be left behind
}

/** Where this page should go right away, or null to stay. */
export function leaveFor(loc = location) {
  const kind = addressKind(loc.hostname);
  if (kind === 'alias' || (kind === 'old' && !storedHere())) return homeUrl(loc);
  return null;
}
