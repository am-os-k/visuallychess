// lichess-login.html: Lichess sends you back here after "Log in with Lichess" (src/lichess.js).
// It finishes the login, then sends this page back to the app (browser tabs and installed apps).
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
  b.onclick = () => location.replace(app);
};

(async () => {
  const r = await finishLogin();
  // the address held a one-time code: take it out of the history either way
  try { history.replaceState(null, '', location.pathname); } catch { /* fine */ }
  if (r.ok) {
    say(`Logged in as ${r.username}`, 'Back to visuallychess…');
    location.replace(app);
    return;
  }
  const where = `browser storage: ${r.mode || 'no login started here'} · installed app: ${isInstalledApp() ? 'yes' : 'no'}`;
  if (r.error === 'denied') say('Not logged in', 'You didn\'t allow the login on Lichess, so nothing changed.');
  else if (r.error === 'nopending') say('This login can\'t be finished here',
    'It was started in another browser or app, whose storage this one can\'t see. Go back to visuallychess and try again.',
    `For the developer: no matching login in this ${where}.`);
  else if (r.error === 'network') say('Couldn\'t reach Lichess', 'Check your connection, then go back to visuallychess and try again.');
  else say('Lichess didn\'t accept the login', 'Go back to visuallychess and try again.', `For the developer: ${r.error} ${r.status || ''} · ${where}`);
  backButton();
})();
