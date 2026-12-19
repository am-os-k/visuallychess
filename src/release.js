// Settings → Version (the version number and "What's new") and Settings → Advanced (the beta version).
//
// The version and its changes come from CHANGELOG.md: build.mjs reads it (tools/changelog.mjs) and puts
// it in the app as __VERSION__ and __CHANGES__. The beta is this app built from the `beta` branch, served
// by GitHub Pages at BETA_URL (.github/workflows/beta.yml). Browsers keep progress per address, so the
// beta has its own progress: Lichess sync or a backup file brings it along. Which copy this is follows
// from the address (isBeta), so the same build serves both.
import { $, esc } from './util.js';
import { HOME } from './address.js';

export const LIVE_URL = `https://${HOME}/`;   // the normal version (src/address.js)
export const BETA_URL = 'https://am-os-k.github.io/visuallychess/';
export const VERSION = typeof __VERSION__ !== 'undefined' ? __VERSION__ : 'dev';
const CHANGES = typeof __CHANGES__ !== 'undefined' ? __CHANGES__ : { next: [], versions: [] };
const BUILD = typeof __BUILD__ !== 'undefined' ? __BUILD__ : '';

/** Is this page the beta version? (its address starts with BETA_URL) */
export function isBeta(href = location.href) {
  try {
    const u = new URL(href), b = new URL(BETA_URL);
    return u.origin === b.origin && u.pathname.startsWith(b.pathname);
  } catch { return false; }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** the build stamp 20261217091200 (UTC) → "17 Dec 2026, 09:12 UTC" */
function buildTime(stamp) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(stamp || '');
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}, ${m[4]}:${m[5]} UTC` : '';
}

// the other copy's address: in this tab (an installed app opens it in its browser view); inside a frame
// (the claude.ai preview) in a new tab, as a link
function openAddress(url) {
  if (window.top === window.self) { location.assign(url); return; }
  const a = Object.assign(document.createElement('a'), { href: url, target: '_blank', rel: 'noopener' });
  document.body.append(a); a.click(); a.remove();
}

/**
 * Fill in Settings → Version and Advanced, and mark the beta.
 * @param {{ synced: () => boolean, saveBackup: () => Promise<unknown>|unknown, go?: (url: string) => void }} o
 *   synced: is progress synced with Lichess here (logged in, sync on)? saveBackup: Settings' "Save backup file".
 */
export function initRelease({ synced, saveBackup, go = openAddress }) {
  const beta = isBeta();
  document.documentElement.classList.toggle('is-beta', beta);
  const tag = $('beta-tag');
  if (tag) tag.hidden = !beta;

  // Version
  const v = VERSION;   // the date it went live: 2026.12.17
  $('ver-line').innerHTML = beta
    ? `<b>Beta version</b>, built ${esc(buildTime(BUILD))}: ${CHANGES.next.length ? `version ${esc(v)} plus the changes under “In the beta”` : `the same as version ${esc(v)}, with nothing new yet`}.`
    : `Version <b>${esc(v)}</b>`;
  const block = (title, items, cls = '') => `<div class="ver-item ${cls}"><h3>${esc(title)}</h3><ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`;
  $('ver-list').innerHTML = [
    beta && CHANGES.next.length ? block('In the beta (not on the normal version yet)', CHANGES.next, 'ver-next') : '',
    ...CHANGES.versions.map((x) => block(x.v, x.items)),
  ].join('');

  // Advanced: the beta
  $('advanced-live').hidden = beta;
  $('advanced-beta').hidden = !beta;
  const pop = $('beta-pop');
  const close = () => { pop.hidden = true; };
  const open = (leaving) => {
    const sync = synced();
    $('beta-pop-title').textContent = leaving ? 'Back to the normal version?' : 'Try the beta version?';
    $('beta-pop-text').innerHTML = leaving
      ? `<p>The normal version is at <b>${esc(LIVE_URL.replace(/^https:\/\//, '').replace(/\/$/, ''))}</b> and keeps its own progress.</p>`
        + (sync ? '<p>What you did here comes along through Lichess sync: log in there too if you haven\'t.</p>'
          : '<p>To take what you did here along, save a backup file first and open it there with <b>Merge</b> (Settings → Backup &amp; other devices), or log in with Lichess on both.</p>')
      : '<p><b>Not recommended for most people.</b> The beta gets new things first, so it updates more often, and now and then something may break or change back.</p>'
        + `<p>It is a separate copy at its own address, <b>${esc(BETA_URL.replace(/^https:\/\//, '').replace(/\/$/, ''))}</b>, with its own progress. `
        + (sync ? 'Your progress comes along when you log in with Lichess there too and switch sync on.</p>'
          : 'To take your progress along, save a backup file first and open it there with <b>Merge</b>, or log in with Lichess on both.</p>')
        + '<p>On a phone you can add the beta to your Home Screen as an app of its own. You can come back any time: Settings → Advanced → Back to the normal version.</p>';
    $('beta-pop-save').hidden = sync;
    $('beta-pop-go').textContent = leaving ? 'Go to the normal version' : 'Open the beta';
    $('beta-pop-go').onclick = () => { close(); go(leaving ? LIVE_URL : BETA_URL); };
    pop.hidden = false;
    $('beta-pop-cancel').focus({ preventScroll: true });
  };
  $('beta-try').onclick = () => open(false);
  $('beta-leave').onclick = () => open(true);
  $('beta-pop-save').onclick = () => saveBackup();
  $('beta-pop-cancel').onclick = close;
  $('beta-pop-x').onclick = close;
  pop.onclick = (e) => { if (e.target === pop) close(); };
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !pop.hidden) { e.preventDefault(); e.stopPropagation(); close(); }
  }, true);
}
