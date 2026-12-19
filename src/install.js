// Home → "Use visuallychess as an app" (#pane-install): how to install the web app on each system.
// This device's section moves to the top and opens. Chrome, Edge and Brave (computers and Android)
// also get a one-step Install button: they hand the page a beforeinstallprompt event to show their
// own install dialog with. Safari and Firefox have no such event, so there only the steps show.
import { $ } from './util.js';
import { isInstalledApp } from './lichess.js';

/** The system the steps are for: ios (iPhone, iPad), android, mac, windows, linux (incl. Chromebook). */
export function deviceOs(ua = navigator.userAgent, touch = navigator.maxTouchPoints || 0) {
  if (/iPhone|iPod|iPad/.test(ua) || (/Macintosh/.test(ua) && touch > 1)) return 'ios';   // iPadOS poses as a Mac
  if (/Android/.test(ua)) return 'android';   // (before Linux: Android says Linux too)
  if (/Windows/.test(ua)) return 'windows';
  if (/Mac OS X|Macintosh/.test(ua)) return 'mac';
  if (/CrOS|Linux|X11/.test(ua)) return 'linux';
  return '';
}

export function initInstall() {
  let offer = null;        // the browser's install dialog, kept for the button
  let installed = false;   // installed from this page (or the browser's own menu) during this visit
  // Chrome fires this soon after the page loads when the app can be installed and isn't yet.
  // preventDefault keeps Chrome's own bar away on Android; its menu entry and the address bar
  // icon stay.
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); offer = e; render(); });
  window.addEventListener('appinstalled', () => { offer = null; installed = true; render(); });
  $('inst-btn').onclick = async () => {
    const o = offer; if (!o) return;
    offer = null;   // a dialog can only be shown once
    try {
      await o.prompt();
      if ((await o.userChoice)?.outcome === 'accepted') installed = true;
    } catch { /* not allowed here */ }
    render();
  };
  const os = deviceOs(), here = os && $('inst-list').querySelector(`[data-os="${os}"]`);
  if (here) {
    $('inst-list').prepend(here);
    here.open = true;
    here.querySelector('.inst-here').hidden = false;
  }
  function render() {
    const app = isInstalledApp(), note = $('inst-now');
    note.textContent = app ? 'You are using the installed app right now.'
      : installed ? 'Installed: open visuallychess from your home screen, Dock, Start menu or app launcher.' : '';
    note.hidden = !note.textContent;
    $('inst-one').hidden = !offer || app || installed;
  }
  render();
  return { render, os };
}
