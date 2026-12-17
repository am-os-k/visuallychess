// Home → Feedback (#pane-feedback): a message and, if people like, an email address for an answer.
// Sent to the sync function (op 'feedback', sync/feedback.js), which keeps it in Paris and mails the
// owner one digest a day. No login needed. Along with what people type, only the app's version number
// goes (with "beta" on the beta copy). Spam traps the server checks: "website" is a field people never see (it stays empty), and
// "ms" is how long the page was open: under 3 seconds counts as a bot, so the app waits until then.
import { $ } from './util.js';
import { net } from './net.js';
import { SYNC_URL } from './sync.js';

export const MAX = 2000;
const MIN_MS = 3000;
export const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;   // as the server checks it
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export function initFeedback({ build = 'dev' } = {}) {
  let openedAt = 0, sending = false;
  const msg = $('fb-msg'), email = $('fb-email'), note = $('fb-note'), count = $('fb-count');
  const say = (text, kind = '') => { note.textContent = text; note.className = `small fb-note${kind ? ` ${kind}` : ''}`; };
  const left = () => {
    const n = msg.value.length;
    const chars = (k) => `${k} character${k === 1 ? '' : 's'}`;
    count.textContent = n > MAX ? `${chars(n - MAX)} too many` : n > MAX - 200 ? `${chars(MAX - n)} left` : '';
    count.classList.toggle('bad', n > MAX);
  };
  msg.addEventListener('input', () => { left(); if (note.classList.contains('bad')) say(''); });
  email.addEventListener('input', () => { if (note.classList.contains('bad')) say(''); });

  async function send(e) {
    e.preventDefault();
    if (sending) return;
    const text = msg.value.trim(), mail = email.value.trim();
    if (!text) { say('Write a message first.', 'bad'); msg.focus(); return; }
    if (text.length > MAX) { say(`That's too long: at most ${MAX.toLocaleString('en')} characters.`, 'bad'); msg.focus(); return; }
    if (mail && (mail.length > 254 || !EMAIL.test(mail))) { say('That email address doesn\'t look right. Leave it empty if you don\'t need an answer.', 'bad'); email.focus(); return; }
    if (!SYNC_URL) { say('Feedback can\'t be sent from this copy of the app.', 'bad'); return; }
    if (net.offline) { say('Offline mode is on (Settings → Privacy), so nothing can be sent. Switch it off to send your message.', 'bad'); return; }
    if (navigator.onLine === false) { say('You\'re offline. Your message stays here: send it when you\'re back online.', 'bad'); return; }
    sending = true;
    $('fb-send').disabled = true;
    say('Sending…');
    try {
      const open = Date.now() - openedAt;
      if (open < MIN_MS) await wait(MIN_MS - open + 50);
      const res = await fetch(SYNC_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: JSON.stringify({ op: 'feedback', message: text, email: mail, build, website: $('fb-website').value, ms: Date.now() - openedAt }) });
      const why = res.ok ? '' : (await res.json().catch(() => ({}))).error;
      if (res.ok) { done(mail); return; }
      if (res.status === 429) say('You\'ve sent several messages in the last hour. Please try again a bit later: your message stays here.', 'bad');
      else if (res.status === 503 && why === 'full') say('A lot of feedback came in today. Please try again tomorrow: your message stays here.', 'bad');
      else if (why === 'email') say('That email address doesn\'t look right. Leave it empty if you don\'t need an answer.', 'bad');
      else say(`Your message couldn't be sent (error ${res.status}). Please try again later: it stays here.`, 'bad');
    } catch {
      say('Your message couldn\'t be sent: no connection to the server. Please try again later: it stays here.', 'bad');
    } finally {
      sending = false;
      $('fb-send').disabled = false;
    }
  }
  function done(mail) {
    msg.value = ''; email.value = ''; left();
    say('');
    $('fb-form').hidden = true;
    $('fb-thanks').hidden = false;
    $('fb-thanks-text').textContent = `Thank you! Your message was sent.${mail ? ' If it needs an answer, you\'ll get one by email.' : ''}`;
    $('fb-thanks').focus();
  }
  $('fb-form').addEventListener('submit', send);
  $('fb-again').onclick = () => { $('fb-thanks').hidden = true; $('fb-form').hidden = false; openedAt = Date.now(); msg.focus(); };

  return {
    /** The page was opened: the 3-second clock starts (it keeps running while a message is written). */
    show() { if (!msg.value) openedAt = Date.now(); },
  };
}
