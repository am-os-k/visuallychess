// lichess-login.html: Lichess sends you back here after "Log in with Lichess" (src/lichess.js).
// It finishes the login, then either returns this tab to the app (browser tab) or tells the app
// and closes itself (the window an installed app opened).
import { finishLogin, appUrl, isInstalledApp } from './lichess.js';

const $ = (id) => document.getElementById(id);
const say = (title, text, detail = '') => {
  $('title').textContent = title; $('text').textContent = text;
  $('detail').textContent = detail; $('detail').hidden = !detail;
};
const app = appUrl();
const backButton = (label = 'Back to visuallychess') => {
  const b = $('back');
  b.textContent = label; b.hidden = false;
  b.onclick = () => {
    window.close();                                        // the app's own login window
    setTimeout(() => location.replace(app), 300);           // not closable: open the app here instead
  };
};

(async () => {
  const r = await finishLogin();
  // the address held a one-time code: take it out of the history either way
  try { history.replaceState(null, '', location.pathname); } catch { /* fine */ }
  if (r.ok) {
    if (r.mode === 'redirect') { say(`Logged in as ${r.username}`, 'Back to visuallychess…'); location.replace(app); return; }
    say(`Logged in as ${r.username}`, 'Going back to visuallychess…');
    window.close();
    setTimeout(() => { say(`Logged in as ${r.username}`, 'You can close this window: visuallychess knows you are logged in.'); backButton(); }, 500);
    return;
  }
  const where = `browser storage: ${r.mode || 'no login started here'} · installed app: ${isInstalledApp() ? 'yes' : 'no'}`;
  if (r.error === 'denied') say('Not logged in', 'You didn\'t allow the login on Lichess, so nothing changed.');
  else if (r.error === 'nopending') say('This login can\'t be finished here',
    'It was started in a window or app whose storage this one can\'t see (on an iPhone this happens when the home-screen app hands the login to Safari). Go back to visuallychess and try again.',
    `For the developer: no matching login in this ${where}.`);
  else if (r.error === 'network') say('Couldn\'t reach Lichess', 'Check your connection, then go back to visuallychess and try again.');
  else say('Lichess didn\'t accept the login', 'Go back to visuallychess and try again.', `For the developer: ${r.error} ${r.status || ''} · ${where}`);
  backButton();
})();
